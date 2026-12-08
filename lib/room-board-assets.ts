import { env } from "cloudflare:workers";
import { and, eq, gt, isNull, lte, not, or, sql, type SQLWrapper } from "drizzle-orm";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { getDb } from "@/db";
import { boardAssets, boardItems, boardVideoViews, members, rooms } from "@/db/schema";
import { filmLifetime, filmPartSize } from "./film-format";
import {
  boardAssetId, boardAssetType, boardGifBytes, boardImageLifetimeMaxSeconds, boardMediaPath,
  boardVideoBytes, boardVideoCaptionMaxLength, boardVideoMaxSeconds,
  readBoardAspect, readBoardBox, readBoardOpacity, type BoardImage, type BoardVideo,
} from "./room-board";
import { presenceWindow } from "./room-signals";
import { RequestError } from "./rooms";

type Asset = typeof boardAssets.$inferSelect;
type BoardMedia = (BoardImage | BoardVideo) & { at: number };
const uploadLifetime = 30 * 60 * 1000;
const videoGrace = 60 * 1000;
const maxPending = 3;
const noCache = { "Cache-Control": "private, no-store" };
const dialect = new SQLiteSyncDialect();
const loopingVideo = sql`json_type(${boardItems.data}, '$.loop') IS 'true'`;
export const boardItemExpiresAt = sql<number | null>`json_extract(${boardItems.data}, '$.expiresAt')`;
let nextCleanup = 0;

export function boardImageUnexpired(now: number) {
  return sql`coalesce(${boardItemExpiresAt} > ${now}, 1)`;
}

export function readBoardCaption(value: unknown) {
  if (value !== undefined && (typeof value !== "string" || value.length > boardVideoCaptionMaxLength)) {
    throw new RequestError(400, `La légende doit faire au maximum ${boardVideoCaptionMaxLength} caractères.`);
  }
  return value?.trim();
}

export function readBoardImageLifetime(value: unknown) {
  if (value === undefined || value === null) return value;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > boardImageLifetimeMaxSeconds) {
    throw new RequestError(400, `La durée d’affichage doit être comprise entre 1 et ${boardImageLifetimeMaxSeconds} secondes.`);
  }
  return value;
}

export function readBoardImageOpacity(value: unknown) {
  if (value === undefined) return value;
  const opacity = readBoardOpacity(value);
  if (opacity === null) throw new RequestError(400, "L’opacité de l’image doit être comprise entre 0 et 100 %.");
  return opacity;
}

function readBoardAngle(value: unknown) {
  if (value !== undefined && (typeof value !== "number" || !Number.isInteger(value) || value < -180 || value > 180)) {
    throw new RequestError(400, "Rotation du média invalide.");
  }
  return value;
}

function readBoardTilts(input: Record<string, unknown>) {
  return { tiltX: readBoardAngle(input.tiltX), tiltY: readBoardAngle(input.tiltY) };
}

export function readBoardFrameAngles(input: Record<string, unknown>) {
  return { angle: readBoardAngle(input.angle), ...readBoardTilts(input) };
}

function readVideoOptions(input: Record<string, unknown>) {
  const { muted, loop, caption } = input;
  if (muted !== undefined && typeof muted !== "boolean") throw new RequestError(400, "Réglage audio de la vidéo invalide.");
  if (loop !== undefined && typeof loop !== "boolean") throw new RequestError(400, "Réglage de lecture en boucle invalide.");
  return { muted, loop, caption: readBoardCaption(caption) };
}

function bucket() {
  if (!env.BUCKET) throw new RequestError(503, "Le stockage des médias du calque est indisponible.");
  return env.BUCKET;
}

function assetKey(code: string, id: string) {
  return `room-board-assets/${code}/${id}`;
}

async function member(code: string, token: string, byCookie = false) {
  const entry = await getDb().select({ mediaToken: members.mediaToken }).from(members)
    .where(and(eq(members.code, code), eq(byCookie ? members.mediaToken : members.token, token), gt(members.seenAt, 0))).get();
  if (!entry) throw new RequestError(403, "Rejoins le salon pour accéder à ce média.");
  return entry;
}

async function getAsset(code: string, id: string) {
  if (!boardAssetId.test(id)) throw new RequestError(404, "Média du calque introuvable.");
  const asset = await getDb().select().from(boardAssets).where(and(eq(boardAssets.id, id), eq(boardAssets.code, code))).get();
  if (!asset || asset.status === "deleting") throw new RequestError(404, "Média du calque introuvable.");
  if (asset.expiresAt !== null && asset.expiresAt <= Date.now()) throw new RequestError(410, "Ce média du calque a expiré.");
  return asset;
}

async function ownedAsset(code: string, id: string, token: string) {
  await member(code, token);
  const asset = await getAsset(code, id);
  if (asset.owner !== token) throw new RequestError(403, "Seule la personne qui envoie le média peut terminer son transfert.");
  return asset;
}

async function publishedAsset(asset: Asset) {
  const row = await getDb().select({ data: boardItems.data, at: boardItems.createdAt }).from(boardItems)
    .where(and(eq(boardItems.code, asset.code), eq(boardItems.id, asset.id))).get();
  if (asset.status !== "ready" || !row) throw new RequestError(404, "Ce média n’est plus sur le calque.");
  return { ...JSON.parse(row.data), at: row.at } as BoardMedia;
}

function unfinishedViewers(code: SQLWrapper, id: SQLWrapper, now: number) {
  return sql`EXISTS (
    SELECT 1 FROM ${members}
    WHERE ${members.code} = ${code} AND ${members.seenAt} > ${now - presenceWindow}
    AND NOT EXISTS (
      SELECT 1 FROM ${boardVideoViews}
      WHERE ${boardVideoViews.assetId} = ${id} AND ${boardVideoViews.token} = ${members.token}
    )
  )`;
}

function cleanupCondition(now: number) {
  const loopExists = sql`EXISTS (
    SELECT 1 FROM ${boardItems} WHERE ${boardItems.code} = ${boardAssets.code} AND ${boardItems.id} = ${boardAssets.id}
      AND ${loopingVideo}
  )`;
  return or(eq(boardAssets.status, "deleting"), lte(boardAssets.expiresAt, now),
    and(eq(boardAssets.status, "ready"), not(eq(boardAssets.mime, "image/gif")), not(loopExists),
      not(unfinishedViewers(boardAssets.code, boardAssets.id, now))),
    and(eq(boardAssets.status, "ready"), sql`NOT EXISTS (
      SELECT 1 FROM ${boardItems} WHERE ${boardItems.code} = ${boardAssets.code} AND ${boardItems.id} = ${boardAssets.id}
    )`));
}

async function discardAsset(asset: Asset) {
  const storage = bucket();
  const key = assetKey(asset.code, asset.id);
  if (asset.status !== "ready") await storage.resumeMultipartUpload(key, asset.uploadId).abort().catch(() => {});
  await storage.delete(key);
  const db = getDb();
  const itemScope = and(eq(boardItems.code, asset.code), eq(boardItems.id, asset.id));
  const pendingDelete = and(eq(boardAssets.id, asset.id), eq(boardAssets.status, "deleting"));
  await db.batch([
    db.update(rooms).set({ boardRevision: sql`${rooms.boardRevision} + 1`, boardFullRevision: sql`${rooms.boardRevision} + 1` })
      .where(and(eq(rooms.code, asset.code), sql`EXISTS (SELECT 1 FROM ${boardItems} WHERE ${itemScope})`)),
    db.delete(boardItems).where(itemScope),
    db.delete(boardAssets).where(pendingDelete),
  ]);
}

export async function cleanBoardAssets() {
  const now = Date.now();
  if (!env.BUCKET || now < nextCleanup) return;
  nextCleanup = now + 60_000;
  try {
    const db = getDb();
    const condition = cleanupCondition(now);
    const candidates = await db.select().from(boardAssets).where(condition).limit(12);
    const results = await Promise.allSettled(candidates.map(async (asset) => {
      const row = await db.update(boardAssets).set({ status: "deleting" }).where(and(eq(boardAssets.id, asset.id), condition))
        .returning({ id: boardAssets.id }).get();
      if (row) await discardAsset(asset);
    }));
    for (const result of results) if (result.status === "rejected") console.error("Nettoyage d’un média du calque", result.reason);
  } catch (error) {
    console.error("Nettoyage des médias du calque", error);
  }
}

export async function finishBoardVideoView(code: string, id: string, token: string, epoch: unknown = 0) {
  await member(code, token);
  if (!boardAssetId.test(id)) throw new RequestError(404, "Média du calque introuvable.");
  if (typeof epoch !== "number" || !Number.isSafeInteger(epoch) || epoch < 0) {
    throw new RequestError(400, "Version de lecture invalide.");
  }
  const db = getDb();
  const now = Date.now();
  const videoScope = and(eq(boardItems.id, id), eq(boardItems.code, code), eq(boardItems.kind, "video"), not(loopingVideo),
    sql`json_extract(${boardItems.data}, '$.expiresAt') > ${now}`,
    sql`coalesce(json_extract(${boardItems.data}, '$.playbackEpoch'), 0) = ${epoch}`);
  const finished = and(videoScope, not(unfinishedViewers(boardItems.code, boardItems.id, now)));
  const mark = dialect.sqlToQuery(sql`
    INSERT OR IGNORE INTO ${boardVideoViews} ("asset_id", "token")
    SELECT ${boardAssets.id}, ${token} FROM ${boardAssets}
    WHERE ${boardAssets.id} = ${id} AND ${boardAssets.code} = ${code} AND ${boardAssets.status} = 'ready'
      AND EXISTS (SELECT 1 FROM ${boardItems} WHERE ${videoScope})
  `);
  const record = db.$client.prepare(mark.sql).bind(...mark.params);
  const clock = db.update(rooms).set({ boardRevision: sql`${rooms.boardRevision} + 1`, boardFullRevision: sql`${rooms.boardRevision} + 1` })
    .where(and(eq(rooms.code, code), sql`EXISTS (SELECT 1 FROM ${boardItems} WHERE ${finished})`));
  const remove = db.delete(boardItems).where(finished);
  const queries = [clock, remove].map((query) => {
    const { sql: statement, params } = query.toSQL();
    return db.$client.prepare(statement).bind(...params);
  });
  await db.$client.batch([record, ...queries]);
}

export async function updateBoardMediaOptions(code: string, id: string, generation: number, kind: "image" | "video",
  input: Record<string, unknown>) {
  const image = kind === "image";
  const { muted, loop, caption } = image
    ? { muted: undefined, loop: undefined, caption: readBoardCaption(input.caption) }
    : readVideoOptions(input);
  const lifetime = image ? readBoardImageLifetime(input.lifetime) : undefined;
  const now = Date.now();
  const patch = JSON.stringify({
    ...(muted === undefined ? {} : { muted: muted || null }),
    ...(loop === undefined ? {} : { loop: loop || null }),
    ...(caption === undefined ? {} : { caption: caption || null }),
    ...(lifetime === undefined ? {} : { lifetime, expiresAt: lifetime === null ? null : now + lifetime * 1000 }),
    opacity: image ? readBoardImageOpacity(input.opacity) : undefined,
    ...readBoardTilts(input),
  });
  if (patch === "{}") throw new RequestError(400, "Choisis au moins un réglage à modifier.");
  const db = getDb();
  const roomScope = and(eq(rooms.code, code), eq(rooms.boardGeneration, generation));
  const nextRevision = sql<number>`(SELECT ${rooms.boardRevision} + 1 FROM ${rooms} WHERE ${rooms.code} = ${code})`;
  const assetScope = and(eq(boardAssets.code, code), eq(boardAssets.id, id), eq(boardAssets.status, "ready"),
    image ? or(isNull(boardAssets.expiresAt), gt(boardAssets.expiresAt, now)) : gt(boardAssets.expiresAt, now));
  const itemScope = and(eq(boardItems.code, code), eq(boardItems.id, id), eq(boardItems.kind, kind));
  const mergedData = sql`json_patch(${boardItems.data}, ${patch})`;
  const changedLoop = loop ? not(loopingVideo) : loopingVideo;
  const milliseconds = sql`(json_extract(${boardItems.data}, '$.duration') * 1000)`;
  const wholeMilliseconds = sql`CAST(${milliseconds} AS INTEGER)`;
  const expiry = loop ? now + filmLifetime : sql`${now + videoGrace} + ${wholeMilliseconds} + (${milliseconds} > ${wholeMilliseconds})`;
  const data = loop === undefined ? mergedData : sql`CASE WHEN ${changedLoop}
    THEN json_set(${mergedData}, '$.expiresAt', ${expiry}, '$.playbackEpoch', ${nextRevision}) ELSE ${mergedData} END`;

  // The new item revision is visible to the remaining statements in this transaction.
  const changedItem = and(itemScope, eq(boardItems.revision, nextRevision));
  const changedPlayback = and(changedItem, sql`json_extract(${boardItems.data}, '$.playbackEpoch') = ${nextRevision}`);
  const changedExpiry = image && lifetime !== undefined ? changedItem : changedPlayback;
  const newExpiry = sql<number | null>`(SELECT ${boardItemExpiresAt} FROM ${boardItems} WHERE ${changedExpiry})`;
  const assetExists = sql`EXISTS (SELECT 1 FROM ${boardAssets} WHERE ${assetScope})`;
  const [updated, , , clocks] = await db.batch([
    db.update(boardItems).set({ data, revision: nextRevision }).where(and(itemScope,
      image ? boardImageUnexpired(now) : gt(boardItemExpiresAt, now),
      sql`EXISTS (SELECT 1 FROM ${rooms} WHERE ${roomScope})`,
      image ? sql`(${boardItems.image} IS NOT NULL OR ${assetExists})` : assetExists))
      .returning({ data: boardItems.data, at: boardItems.createdAt }),
    db.update(boardAssets).set({ expiresAt: newExpiry }).where(and(assetScope, sql`EXISTS (SELECT 1 FROM ${boardItems} WHERE ${changedExpiry})`)),
    db.delete(boardVideoViews).where(and(eq(boardVideoViews.assetId, id), sql`EXISTS (SELECT 1 FROM ${boardItems} WHERE ${changedPlayback})`)),
    db.update(rooms).set({ boardRevision: nextRevision, activeAt: sql`max(coalesce(${rooms.activeAt}, 0), ${now})` })
      .where(and(roomScope, sql`EXISTS (SELECT 1 FROM ${boardItems} WHERE ${changedItem})`))
      .returning({ generation: rooms.boardGeneration, revision: rooms.boardRevision }),
  ]);
  if (updated[0] && clocks[0]) {
    return { item: { ...JSON.parse(updated[0].data), at: updated[0].at } as BoardMedia, ...clocks[0] };
  }
  const current = await db.select({ generation: rooms.boardGeneration }).from(rooms).where(eq(rooms.code, code)).get();
  if (current?.generation !== generation) throw new RequestError(409, "Le calque a été remis à zéro.");
  if (!image) await getAsset(code, id);
  throw new RequestError(404, "Ce média n’est plus sur le calque.");
}

export async function startBoardAsset(code: string, token: string, input: Record<string, unknown>) {
  await member(code, token);
  const mime = typeof input.name === "string" ? boardAssetType(input.name) : null;
  if (!mime) throw new RequestError(415, "Choisis un GIF ou une vidéo MP4 ou WebM.");
  const isGif = mime === "image/gif";
  const size = input.size;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 12 || size > (isGif ? boardGifBytes : boardVideoBytes)) {
    throw new RequestError(413, isGif ? "Le GIF doit faire au maximum 25 Mo." : "La vidéo doit faire au maximum 150 Mo.");
  }
  await cleanBoardAssets();
  const now = Date.now();
  const id = crypto.randomUUID();
  const upload = await bucket().createMultipartUpload(assetKey(code, id), { httpMetadata: { contentType: mime } });
  try {
    const row = await getDb().get<{ id: string }>(sql`
      INSERT INTO ${boardAssets} ("id", "code", "owner", "mime", "size", "upload_id", "expires_at", "status")
      SELECT ${id}, ${code}, ${token}, ${mime}, ${size}, ${upload.uploadId}, ${now + uploadLifetime}, 'pending'
      WHERE (SELECT COUNT(*) FROM ${boardAssets} WHERE "code" = ${code} AND "status" = 'pending'
        AND "expires_at" > ${now}) < ${maxPending}
      RETURNING "id"
    `);
    if (!row) throw new RequestError(409, "Trois envois sont déjà en cours dans le salon.");
    return { id };
  } catch (error) {
    await upload.abort().catch(() => {});
    throw error;
  }
}

function matchesHeader(buffer: ArrayBuffer, mime: string) {
  const bytes = new Uint8Array(buffer);
  if (mime === "image/gif") return /^GIF8[79]a$/.test(String.fromCharCode(...bytes.slice(0, 6)));
  if (mime === "video/mp4") return String.fromCharCode(...bytes.slice(4, 8)) === "ftyp";
  return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
}

export async function putBoardAssetPart(code: string, id: string, token: string, request: Request) {
  const asset = await ownedAsset(code, id, token);
  const part = Number(new URL(request.url).searchParams.get("part"));
  if (asset.status !== "pending" || !Number.isInteger(part) || part < 1 || part > Math.ceil(asset.size / filmPartSize)) {
    throw new RequestError(409, "Ce segment ne peut pas être envoyé.");
  }
  const expected = Math.min(filmPartSize, asset.size - (part - 1) * filmPartSize);
  if (Number(request.headers.get("Content-Length")) !== expected) throw new RequestError(413, "Taille du segment invalide.");
  const body = await request.arrayBuffer();
  if (body.byteLength !== expected) throw new RequestError(413, "Le segment est incomplet.");
  if (part === 1 && !matchesHeader(body, asset.mime)) throw new RequestError(415, "Le contenu ne correspond pas au format du fichier.");
  return bucket().resumeMultipartUpload(assetKey(code, id), asset.uploadId).uploadPart(part, body);
}

export async function finishBoardAsset(code: string, id: string, token: string, input: Record<string, unknown>) {
  const asset = await ownedAsset(code, id, token);
  if (asset.status === "ready") return publishedAsset(asset);
  const box = readBoardBox(input.box);
  const generation = input.generation;
  if (!box || typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 0) {
    throw new RequestError(400, "Emplacement du média invalide.");
  }
  const aspect = readBoardAspect(input.aspect);
  if (input.aspect !== undefined && aspect === null) throw new RequestError(400, "Proportions du média invalides.");
  const angles = readBoardFrameAngles(input);
  const isGif = asset.mime === "image/gif";
  const { muted, loop, caption } = isGif
    ? { muted: undefined, loop: undefined, caption: readBoardCaption(input.caption) }
    : readVideoOptions(input);
  const lifetime = isGif ? readBoardImageLifetime(input.lifetime) : undefined;
  const opacity = isGif ? readBoardImageOpacity(input.opacity) : undefined;
  const list = input.parts;
  if (!Array.isArray(list) || list.length !== Math.ceil(asset.size / filmPartSize)
      || !list.every((part, index) => part?.partNumber === index + 1 && typeof part.etag === "string" && /^[\x21-\x7e]{1,512}$/.test(part.etag))) {
    throw new RequestError(400, "La liste des segments transférés est invalide.");
  }
  const duration = input.duration;
  if (!isGif && (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0 || duration > boardVideoMaxSeconds)) {
    throw new RequestError(400, "Durée de vidéo invalide.");
  }
  const storage = bucket();
  const key = assetKey(code, id);
  const object = await storage.head(key) ?? await storage.resumeMultipartUpload(key, asset.uploadId).complete(list)
    .catch(async (error: unknown) => {
      const completed = await storage.head(key);
      if (completed) return completed;
      throw error;
    });
  if (object.size !== asset.size) throw new RequestError(409, "Le fichier transféré est incomplet.");

  const now = Date.now();
  const visual = { id, box, ...(aspect === null ? {} : { aspect }), ...angles, ...(caption ? { caption } : {}) };
  const item: BoardImage | BoardVideo = isGif
    ? { ...visual, kind: "image", mime: "image/gif", opacity, ...(lifetime == null ? {} : { lifetime, expiresAt: now + lifetime * 1000 }) }
    : { ...visual, kind: "video", duration: duration as number,
      expiresAt: now + (loop ? filmLifetime : Math.ceil((duration as number) * 1000) + videoGrace),
      ...(muted ? { muted } : {}), ...(loop ? { loop } : {}) };
  const expectedData = JSON.stringify(item);
  const db = getDb();
  const pending = `"id" = ? AND "code" = ? AND "status" = 'pending' AND "expires_at" > ?`;
  const matchingItem = `"code" = ? AND "id" = ? AND "created_at" = ? AND "data" = ?`;
  const attached = `EXISTS (SELECT 1 FROM room_board_items WHERE ${matchingItem})`;
  const currentGeneration = `(SELECT board_generation FROM rooms WHERE code = ?) = ?`;
  const imageCapacity = dialect.sqlToQuery(isGif ? sql`
    AND (SELECT COUNT(*) FROM ${boardItems} WHERE ${boardItems.code} = ${code} AND ${boardItems.kind} = 'image'
      AND ${boardImageUnexpired(now)}) < 20
  ` : sql``);
  const [inserted, roomUpdate, ready] = await db.$client.batch([
    db.$client.prepare(`
      INSERT OR IGNORE INTO room_board_items ("code", "id", "kind", "created_at", "data", "writer", "revision")
      SELECT ?, ?, ?, ?, ?, ?, (SELECT board_revision + 1 FROM rooms WHERE code = ?)
      WHERE ${currentGeneration} AND EXISTS (SELECT 1 FROM room_board_assets WHERE ${pending})
        ${imageCapacity.sql}
    `).bind(code, id, item.kind, now, expectedData, token, code, code, generation, id, code, now, ...imageCapacity.params),
    db.$client.prepare(`
      UPDATE rooms SET board_revision = board_revision + 1, active_at = max(coalesce(active_at, 0), ?)
      WHERE "code" = ? AND board_generation = ? AND ${attached}
        AND EXISTS (SELECT 1 FROM room_board_assets WHERE ${pending})
    `).bind(now, code, generation, code, id, now, expectedData, id, code, now),
    db.$client.prepare(`
      UPDATE room_board_assets SET "status" = 'ready', "expires_at" = ?
      WHERE ${pending} AND ${currentGeneration} AND ${attached}
    `).bind(item.expiresAt ?? null, id, code, now, code, generation, code, id, now, expectedData),
  ]);
  if (inserted.meta.changes && roomUpdate.meta.changes && ready.meta.changes) return { ...item, at: now };
  const updated = await db.select().from(boardAssets).where(eq(boardAssets.id, id)).get();
  if (!updated || updated.status === "deleting") {
    await storage.delete(key);
    throw new RequestError(409, "L’envoi du média a été annulé.");
  }
  const current = await db.select({ generation: rooms.boardGeneration }).from(rooms).where(eq(rooms.code, code)).get();
  if (current?.generation !== generation) throw new RequestError(409, "Le calque a été remis à zéro.");
  if (updated.status === "ready") return publishedAsset(updated);
  if (updated.expiresAt !== null && updated.expiresAt <= now) throw new RequestError(410, "L’envoi du média a expiré.");
  throw new RequestError(409, isGif ? "Le calque contient déjà 20 images." : "La vidéo n’a pas pu être ajoutée au calque.");
}

export async function cancelBoardAsset(code: string, id: string, token: string) {
  const asset = await ownedAsset(code, id, token);
  const claimed = await getDb().update(boardAssets).set({ status: "deleting" })
    .where(and(eq(boardAssets.id, id), eq(boardAssets.status, "pending"))).returning({ id: boardAssets.id }).get();
  if (!claimed) throw new RequestError(409, "Le transfert est déjà terminé.");
  await discardAsset(asset);
}

export async function boardAssetAccess(code: string, id: string, token: string) {
  const own = await member(code, token);
  await publishedAsset(await getAsset(code, id));
  let ticket = own.mediaToken;
  if (!ticket) {
    await getDb().update(members).set({ mediaToken: crypto.randomUUID().replace(/-/g, "") })
      .where(and(eq(members.code, code), eq(members.token, token), isNull(members.mediaToken)));
    ticket = (await member(code, token)).mediaToken;
  }
  if (!ticket) throw new RequestError(403, "Impossible d’autoriser l’accès au média.");
  const cookie = `projection-board-media=${ticket}; Path=${boardMediaPath(code)}; Max-Age=86400; HttpOnly; Secure; SameSite=Strict`;
  return Response.json({ url: boardMediaPath(code, id) }, { headers: { ...noCache, "Set-Cookie": cookie } });
}

function byteRange(value: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end) return null;
  return { offset: start, length: end - start + 1 };
}

export async function streamBoardAsset(code: string, id: string, request: Request) {
  const ticket = request.headers.get("Cookie")?.match(/(?:^|;\s*)projection-board-media=([a-f0-9]{32})(?:;|$)/)?.[1];
  if (!ticket) throw new RequestError(403, "Accès au média réservé aux participants.");
  await member(code, ticket, true);
  const asset = await getAsset(code, id);
  await publishedAsset(asset);
  const value = request.headers.get("Range");
  const range = value ? byteRange(value, asset.size) : null;
  const headers = new Headers({ ...noCache, "Accept-Ranges": "bytes", "Content-Type": asset.mime,
    "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff" });
  if (value && !range) {
    headers.set("Content-Range", `bytes */${asset.size}`);
    return new Response(null, { status: 416, headers });
  }
  if (range) headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${asset.size}`);
  headers.set("Content-Length", String(range?.length ?? asset.size));
  if (request.method === "HEAD") return new Response(null, { status: range ? 206 : 200, headers });
  const object = await bucket().get(assetKey(code, id), range ? { range } : undefined);
  if (!object) throw new RequestError(404, "Média du calque introuvable.");
  return new Response(object.body, { status: range ? 206 : 200, headers });
}
