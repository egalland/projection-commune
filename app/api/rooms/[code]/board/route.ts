import { and, asc, eq, gt, sql, type SQL } from "drizzle-orm";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { getDb } from "@/db";
import { boardItems, members, rooms } from "@/db/schema";
import { boardAssetId, boardImageBytes, boardMaxPoints, boardScale, readBoardAspect, readBoardBox, type BoardItem } from "@/lib/room-board";
import {
  boardImageUnexpired, boardItemExpiresAt, readBoardCaption, readBoardFrameAngles, readBoardImageLifetime, readBoardImageOpacity,
  updateBoardMediaOptions,
} from "@/lib/room-board-assets";
import { presenceWindow } from "@/lib/room-signals";
import { fail, readInput, RequestError, sessionToken } from "@/lib/rooms";

type Context = { params: Promise<{ code: string }> };
const headers = { "Cache-Control": "private, no-store" };
const dialect = new SQLiteSyncDialect();
const versionFields = { generation: rooms.boardGeneration, revision: rooms.boardRevision, fullRevision: rooms.boardFullRevision };
const boardFields = { data: boardItems.data, at: boardItems.createdAt };
const gestureId = sql`coalesce(json_extract("data", '$.gesture'), "id")`;
const undoRetention = 15 * 60 * 1000;

function boardBatch(db: ReturnType<typeof getDb>, statements: SQL[]) {
  return db.$client.batch(statements.map((statement) => {
    const query = dialect.sqlToQuery(statement);
    return db.$client.prepare(query.sql).bind(...query.params);
  }));
}
function unpack(row: { data: string; at: number }): BoardItem {
  return { ...JSON.parse(row.data), at: row.at } as BoardItem;
}

async function authorise(request: Request, code: string, expiredImages?: SQL) {
  const token = sessionToken(request);
  if (!/^[a-f0-9]{12}$/.test(code)) throw new RequestError(404, "Ce salon est introuvable.");
  const db = getDb();
  const hasExpiredImages = expiredImages ? sql<number>`EXISTS (SELECT 1 FROM ${boardItems} WHERE ${expiredImages})` : sql<number>`0`;
  const version = await db.select({ ...versionFields, hasExpiredImages }).from(members)
    .innerJoin(rooms, eq(members.code, rooms.code))
    .where(and(eq(members.code, code), eq(members.token, token), gt(members.seenAt, Date.now() - presenceWindow))).get();
  if (!version) throw new RequestError(403, "Rejoins le salon pour ouvrir le calque.");
  return { db, token, version };
}

function readImage(value: unknown): string {
  if (typeof value !== "string" || value.length > Math.ceil(boardImageBytes / 3) * 4
    || !/^[a-zA-Z0-9+/]+={0,2}$/.test(value)) throw new RequestError(415, "Image WebP invalide ou trop lourde.");
  let image;
  try { image = atob(value); } catch { throw new RequestError(415, "Image WebP invalide."); }
  if (image.length < 20 || image.length > boardImageBytes || image.slice(0, 4) !== "RIFF"
    || !/^WEBPVP8[ LX]/.test(image.slice(8, 16))) throw new RequestError(415, "Image WebP invalide.");
  return value;
}

export async function GET(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const query = new URL(request.url).searchParams;
    const imageId = query.get("image");
    const now = Date.now();
    const expiredImages = sql`${boardItems.code} = ${code} AND ${boardItems.kind} = 'image' AND ${boardItemExpiresAt} <= ${now}`;
    const { db, version } = await authorise(request, code, imageId === null ? expiredImages : undefined);
    if (imageId !== null) {
      if (!boardAssetId.test(imageId)) throw new RequestError(404, "Image introuvable.");
      const row = await db.select({ image: boardItems.image }).from(boardItems)
        .where(and(eq(boardItems.code, code), eq(boardItems.id, imageId), boardImageUnexpired(now))).get();
      if (!row?.image) throw new RequestError(404, "Image introuvable.");
      return new Response(Uint8Array.from(atob(row.image), (char) => char.charCodeAt(0)), {
        headers: { ...headers, "Content-Type": "image/webp", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" },
      });
    }
    if (version.hasExpiredImages) {
      await db.batch([
        db.update(rooms).set({ boardRevision: sql`${rooms.boardRevision} + 1`, boardFullRevision: sql`${rooms.boardRevision} + 1` })
          .where(and(eq(rooms.code, code), sql`EXISTS (SELECT 1 FROM ${boardItems} WHERE ${expiredImages})`)),
        db.delete(boardItems).where(expiredImages),
      ]);
    }
    const live = query.has("live");
    const cursor = query.get("since");
    const numeric = cursor !== null && /^\d+$/.test(cursor) ? Number(cursor) : -1;
    const since = live && Number.isSafeInteger(numeric) && numeric <= version.revision ? numeric : -1;
    if (live && since === version.revision && !version.hasExpiredImages) return new Response(null, { status: 204, headers });
    const [clocks, rows] = await db.batch([
      db.select(versionFields).from(rooms).where(eq(rooms.code, code)),
      db.select(boardFields).from(boardItems).where(and(eq(boardItems.code, code), sql`${boardItems.kind} != 'undone'`,
        sql`(${boardItems.kind} != 'image' OR ${boardImageUnexpired(now)})`,
        sql`(${boardItems.revision} > ${since} OR EXISTS (
          SELECT 1 FROM ${rooms} WHERE ${rooms.code} = ${code} AND ${rooms.boardFullRevision} > ${since}
        ))`)).orderBy(asc(boardItems.createdAt), asc(boardItems.id)),
    ]);
    const current = clocks[0];
    const items = rows.map(unpack);
    return Response.json(live ? {
      generation: current.generation, revision: current.revision, replace: since < current.fullRevision, items,
    } : items, { headers });
  } catch (error) { return fail(error); }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const { db, token, version } = await authorise(request, code);
    const input = await readInput(request, Math.ceil(boardImageBytes / 3) * 4 + 4096);
    const { action, id } = input;
    const generation = input.generation ?? version.generation;
    if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 0) {
      throw new RequestError(400, "Version du calque invalide.");
    }
    const now = Date.now();
    const roomScope = and(eq(rooms.code, code), eq(rooms.boardGeneration, generation));
    const validGeneration = sql`EXISTS (SELECT 1 FROM ${rooms} WHERE ${roomScope})`;
    const resetError = () => new RequestError(409, "Le calque a été remis à zéro.");
    if (action === "clear") {
      const [, changed] = await db.batch([
        db.delete(boardItems).where(and(eq(boardItems.code, code), validGeneration)),
        db.update(rooms).set({ boardGeneration: generation + 1, boardRevision: sql`${rooms.boardRevision} + 1`,
          boardFullRevision: sql`${rooms.boardRevision} + 1`, activeAt: sql`max(coalesce(${rooms.activeAt}, 0), ${now})` }).where(roomScope).returning(versionFields),
      ]);
      if (!changed.length) throw resetError();
      return Response.json(null, { headers: { ...headers, "X-Board-Generation": String(changed[0].generation),
        "X-Board-Revision": String(changed[0].revision) } });
    }
    if (action === "undo") {
      const ownedInk = sql`"code" = ${code} AND "writer" = ${token} AND "kind" IN ('stroke', 'erase')`;
      const [removed, clockResult] = await boardBatch(db, [
        sql`WITH last AS MATERIALIZED (
          SELECT ${gestureId} AS "gesture" FROM ${boardItems} WHERE ${ownedInk}
          ORDER BY "created_at" DESC, "revision" DESC LIMIT 1
        )
        UPDATE ${boardItems} SET "kind" = 'undone', "created_at" = ${now},
          "data" = json_object('gesture', ${gestureId})
        WHERE ${ownedInk} AND ${validGeneration} AND ${gestureId} = (SELECT "gesture" FROM last)
        RETURNING "id"`,
        sql`UPDATE ${rooms} SET "board_revision" = ${rooms.boardRevision} + 1,
          "board_full_revision" = ${rooms.boardRevision} + 1,
          "active_at" = max(coalesce(${rooms.activeAt}, 0), ${now}) WHERE ${roomScope}
          RETURNING "board_revision" AS "revision"`,
        sql`DELETE FROM ${boardItems} WHERE "code" = ${code} AND "kind" = 'undone'
          AND "created_at" < ${now - undoRetention} AND ${validGeneration}`,
      ]);
      const clock = clockResult.results[0] as { revision: number } | undefined;
      if (!clock) throw resetError();
      const undone = (removed.results as { id: string }[]).map((mark) => mark.id);
      return Response.json(undone, { headers: { ...headers, "X-Board-Revision": String(clock.revision) } });
    }
    if (typeof id !== "string" || !boardAssetId.test(id)) throw new RequestError(400, "Objet du calque invalide.");
    if (action === "video-options" || action === "image-options") {
      const updated = await updateBoardMediaOptions(code, id, generation, action === "image-options" ? "image" : "video", input);
      return Response.json(updated.item, { headers: { ...headers, "X-Board-Generation": String(updated.generation),
        "X-Board-Revision": String(updated.revision) } });
    }
    const scope = and(eq(boardItems.code, code), eq(boardItems.id, id));
    const nextRevision = sql`(SELECT ${rooms.boardRevision} + 1 FROM ${rooms} WHERE ${rooms.code} = ${code})`;
    let mutation: SQL;
    if (action === "remove") {
      mutation = sql`DELETE FROM ${boardItems} WHERE ${scope} AND ${validGeneration}`;
    } else if (action === "move") {
      const box = readBoardBox(input.box);
      const aspect = readBoardAspect(input.aspect);
      if (!box || (input.aspect !== undefined && aspect === null)) throw new RequestError(400, "Dimensions du média invalides.");
      const frame = JSON.stringify({ box, ...(aspect === null ? {} : { aspect }), ...readBoardFrameAngles(input) });
      const data = sql`json_patch(${boardItems.data}, ${frame})`;
      mutation = sql`UPDATE ${boardItems} SET "data" = ${data}, "revision" = ${nextRevision}
        WHERE ${scope} AND (("kind" = 'image' AND ${boardImageUnexpired(now)}) OR ("kind" = 'video' AND ${boardItemExpiresAt} > ${now}))
        AND ${validGeneration}`;
    } else {
      let image: string | null = null;
      let allowed = validGeneration;
      let item: BoardItem;
      if (action === "image") {
        const box = readBoardBox(input.box);
        const aspect = readBoardAspect(input.aspect);
        if (!box || (input.aspect !== undefined && aspect === null)) throw new RequestError(400, "Dimensions de l’image invalides.");
        const angles = readBoardFrameAngles(input);
        const caption = readBoardCaption(input.caption);
        const lifetime = readBoardImageLifetime(input.lifetime);
        const opacity = readBoardImageOpacity(input.opacity);
        image = readImage(input.image);
        item = { id, kind: "image", box, opacity, ...(aspect === null ? {} : { aspect }), ...angles,
          ...(caption ? { caption } : {}), ...(lifetime == null ? {} : { lifetime, expiresAt: now + lifetime * 1000 }) };
      } else if (action === "stroke" || action === "erase") {
        const { points, color, width, gesture } = input;
        if (!Array.isArray(points) || !points.length || points.length > boardMaxPoints
          || !points.every((point) => Array.isArray(point) && point.length === 2
            && point.every((coord) => Number.isInteger(coord) && coord >= 0 && coord <= boardScale))
          || (action === "stroke" && (typeof color !== "string" || !/^#[a-f0-9]{6}$/i.test(color)))
          || typeof width !== "number" || !Number.isInteger(width) || width < 2 || width > 64
          || (gesture !== undefined && (typeof gesture !== "string" || !boardAssetId.test(gesture)))) {
          throw new RequestError(400, "Trait invalide.");
        }
        const group = typeof gesture === "string" ? { gesture } : {};
        item = action === "erase" ? { id, kind: action, points, width, ...group }
          : { id, kind: action, points, width, color: color as string, ...group };
        allowed = sql`${validGeneration} AND NOT EXISTS (
          SELECT 1 FROM ${boardItems} WHERE "code" = ${code} AND "writer" = ${token} AND "kind" = 'undone'
            AND ${gestureId} = ${group.gesture ?? id}
        )`;
      } else throw new RequestError(400, "Action du calque inconnue.");
      const limit = item.kind === "image" ? 20 : 600;
      const underLimit = item.kind === "image"
        ? sql`"kind" = 'image' AND ${boardImageUnexpired(now)}`
        : sql`"kind" IN ('stroke', 'erase')`;
      mutation = sql`INSERT INTO ${boardItems} ("code", "id", "kind", "created_at", "data", "image", "writer", "revision")
        SELECT ${code}, ${id}, ${item.kind}, ${now}, ${JSON.stringify(item)}, ${image}, ${token}, ${nextRevision}
        WHERE ${allowed} AND (
          EXISTS (SELECT 1 FROM ${boardItems} WHERE ${scope}) OR
          (SELECT COUNT(*) FROM ${boardItems} WHERE "code" = ${code} AND ${underLimit}) < ${limit}
        )
        ON CONFLICT ("code", "id") DO UPDATE SET "data" = excluded."data", "revision" = excluded."revision"
        WHERE "writer" = excluded."writer" AND "kind" = excluded."kind" AND "kind" != 'image'`;
    }
    const fullRevision = action === "remove" ? sql`${rooms.boardRevision} + 1` : sql`${rooms.boardFullRevision}`;
    const [mutated, clockResult, itemResult] = await boardBatch(db, [
      mutation,
      sql`UPDATE ${rooms} SET "board_revision" = ${rooms.boardRevision} + 1, "board_full_revision" = ${fullRevision},
        "active_at" = max(coalesce(${rooms.activeAt}, 0), ${now}) WHERE ${roomScope}
        RETURNING "board_generation" AS "generation", "board_revision" AS "revision"`,
      sql`SELECT "data", "kind", "created_at" AS "at" FROM ${boardItems} WHERE ${scope}
        ${action === "image" ? sql`AND ${boardImageUnexpired(now)}` : sql``}`,
    ]);
    const changed = clockResult.results as { generation: number; revision: number }[];
    const row = itemResult.results as { data: string; kind: string; at: number }[];
    if (!changed.length) throw resetError();
    if (action !== "remove" && !row.length) {
      if (action === "move") throw new RequestError(404, "Ce média a été retiré.");
      throw new RequestError(409, "Le calque est plein.");
    }
    if (row[0]?.kind === "undone") throw new RequestError(409, "Ce geste a été annulé.");
    if (action === "move" && !mutated.meta.changes) throw new RequestError(404, "Ce média a été retiré.");
    return Response.json(action === "remove" ? null : unpack(row[0]), {
      headers: { ...headers, "X-Board-Generation": String(changed[0].generation), "X-Board-Revision": String(changed[0].revision) },
    });
  } catch (error) { return fail(error); }
}
