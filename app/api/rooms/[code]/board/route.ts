import { and, asc, eq, gt, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { boardItems, members, rooms } from "@/db/schema";
import { boardColors, boardImageBytes, boardMaxPoints, boardScale, readBoardBox, type BoardItem } from "@/lib/room-board";
import { presenceWindow } from "@/lib/room-signals";
import { fail, readInput, RequestError, sessionToken } from "@/lib/rooms";

type Context = { params: Promise<{ code: string }> };
const headers = { "Cache-Control": "private, no-store" };
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

async function authorise(request: Request, code: string) {
  const token = sessionToken(request);
  if (!/^[a-f0-9]{12}$/.test(code)) throw new RequestError(404, "Ce salon est introuvable.");
  const db = getDb();
  const member = await db.select({ token: members.token }).from(members)
    .where(and(eq(members.code, code), eq(members.token, token), gt(members.seenAt, Date.now() - presenceWindow))).get();
  if (!member) throw new RequestError(403, "Rejoins le salon pour ouvrir le calque.");
  return db;
}

function readImage(value: unknown) {
  if (typeof value !== "string" || value.length > Math.ceil(boardImageBytes / 3) * 4
    || !/^[a-zA-Z0-9+/]+={0,2}$/.test(value)) throw new RequestError(415, "Image WebP invalide ou trop lourde.");
  let image;
  try { image = atob(value); } catch { throw new RequestError(415, "Image WebP invalide."); }
  if (image.length < 20 || image.length > boardImageBytes || image.slice(0, 4) !== "RIFF"
    || !/^WEBPVP8[ LX]/.test(image.slice(8, 16))) throw new RequestError(415, "Image WebP invalide.");
  return image;
}

export async function GET(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const db = await authorise(request, code);
    const imageId = new URL(request.url).searchParams.get("image");
    if (imageId !== null) {
      if (!idPattern.test(imageId)) throw new RequestError(404, "Image introuvable.");
      const row = await db.select({ image: boardItems.image }).from(boardItems)
        .where(and(eq(boardItems.code, code), eq(boardItems.id, imageId))).get();
      if (!row?.image) throw new RequestError(404, "Image introuvable.");
      return new Response(Uint8Array.from(atob(row.image), (char) => char.charCodeAt(0)), {
        headers: { ...headers, "Content-Type": "image/webp", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" },
      });
    }
    const items = await db.select({ data: boardItems.data }).from(boardItems)
      .where(eq(boardItems.code, code)).orderBy(asc(boardItems.createdAt), asc(boardItems.id));
    const data = `[${items.map((item) => item.data).join(",")}]`;
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data)));
    const etag = `"${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}"`;
    const responseHeaders = { ...headers, ETag: etag };
    return request.headers.get("If-None-Match") === etag
      ? new Response(null, { status: 304, headers: responseHeaders })
      : new Response(data, { headers: { ...responseHeaders, "Content-Type": "application/json" } });
  } catch (error) { return fail(error); }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const db = await authorise(request, code);
    const input = await readInput(request, Math.ceil(boardImageBytes / 3) * 4 + 4096);
    const { action, id } = input;
    const now = Date.now();
    const touchRoom = () => db.update(rooms).set({ activeAt: sql`max(coalesce(${rooms.activeAt}, 0), ${now})` }).where(eq(rooms.code, code));
    if (action === "clear") {
      await db.batch([db.delete(boardItems).where(eq(boardItems.code, code)), touchRoom()]);
      return Response.json(null, { headers });
    }
    if (typeof id !== "string" || !idPattern.test(id)) throw new RequestError(400, "Objet du calque invalide.");
    const scope = and(eq(boardItems.code, code), eq(boardItems.id, id));
    let item: BoardItem | null = null;
    if (action === "remove") {
      await db.delete(boardItems).where(scope);
    } else if (action === "move") {
      const box = readBoardBox(input.box);
      if (!box) throw new RequestError(400, "Dimensions de l’image invalides.");
      const angle = input.angle;
      if (angle !== undefined && (typeof angle !== "number" || !Number.isInteger(angle) || angle < -180 || angle > 180)) {
        throw new RequestError(400, "Rotation de l’image invalide.");
      }
      const withBox = sql`json_set(${boardItems.data}, '$.box', json(${JSON.stringify(box)}))`;
      const data = angle === undefined ? withBox : sql`json_set(${withBox}, '$.angle', ${angle})`;
      const row = await db.update(boardItems).set({ data })
        .where(and(scope, eq(boardItems.kind, "image"))).returning({ data: boardItems.data }).get();
      if (!row) throw new RequestError(404, "Cette image a été retirée.");
      item = JSON.parse(row.data) as BoardItem;
    } else {
      let image: string | null = null;
      if (action === "image") {
        const box = readBoardBox(input.box);
        if (!box) throw new RequestError(400, "Dimensions de l’image invalides.");
        readImage(input.image);
        image = input.image as string;
        item = { id, kind: "image", box };
      } else if (action === "stroke") {
        const { points, color, width } = input;
        if (!Array.isArray(points) || !points.length || points.length > boardMaxPoints
          || !points.every((point) => Array.isArray(point) && point.length === 2
            && point.every((coord) => Number.isInteger(coord) && coord >= 0 && coord <= boardScale))
          || typeof color !== "string" || !boardColors.some((choice) => choice === color)
          || typeof width !== "number" || ![2, 4, 7].includes(width)) {
          throw new RequestError(400, "Trait invalide.");
        }
        item = { id, kind: "stroke", points, color, width };
      } else throw new RequestError(400, "Action du calque inconnue.");
      const limit = item.kind === "image" ? 20 : 180;
      const inserted = await db.run(sql`INSERT OR IGNORE INTO ${boardItems} ("code", "id", "kind", "created_at", "data", "image")
        SELECT ${code}, ${id}, ${item.kind}, ${now}, ${JSON.stringify(item)}, ${image}
        WHERE (SELECT COUNT(*) FROM ${boardItems} WHERE "code" = ${code} AND "kind" = ${item.kind}) < ${limit}`);
      if (!inserted.meta.changes) {
        const existing = await db.select({ data: boardItems.data }).from(boardItems).where(scope).get();
        if (!existing) throw new RequestError(409, `Le calque est plein (${limit} ${item.kind === "image" ? "images" : "traits"} maximum).`);
        item = JSON.parse(existing.data) as BoardItem;
      }
    }
    await touchRoom();
    return Response.json(item, { headers });
  } catch (error) { return fail(error); }
}
