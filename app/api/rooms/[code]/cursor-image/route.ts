import { env } from "cloudflare:workers";
import { and, eq, gt } from "drizzle-orm";
import { getDb } from "@/db";
import { members } from "@/db/schema";
import { cursorImageId, isSharedCursorPng, maxSharedCursorBytes } from "@/lib/cursor-png";
import { fail, RequestError, sessionToken } from "@/lib/rooms";
import { presenceWindow } from "@/lib/room-signals";

type Context = { params: Promise<{ code: string }> };
const privateHeaders = { "Cache-Control": "private, no-store" };

function storage() {
  if (!env.BUCKET) throw new RequestError(503, "Le stockage des curseurs est indisponible.");
  return env.BUCKET;
}

function objectKey(code: string, id: string) {
  return `room-cursors/${code}/${id}`;
}

export async function PUT(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const owner = await getDb().select({ id: members.cursorId }).from(members).where(and(
      eq(members.code, code), eq(members.token, sessionToken(request)),
      eq(members.cursorShared, true), gt(members.seenAt, Date.now() - presenceWindow),
    )).get();
    if (!owner?.id) throw new RequestError(403, "Active le partage du curseur dans le salon.");
    if (request.headers.get("content-type") !== "image/png" || !request.body) {
      throw new RequestError(415, "Choisis une image PNG.");
    }

    const reader = request.body.getReader();
    const buffer = new Uint8Array(maxSharedCursorBytes);
    let length = 0;
    try {
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        if (length + part.value.length > buffer.length) {
          await reader.cancel();
          throw new RequestError(413, "L’image du curseur est trop lourde.");
        }
        buffer.set(part.value, length);
        length += part.value.length;
      }
    } finally { reader.releaseLock(); }

    const bytes = buffer.subarray(0, length);
    if (!isSharedCursorPng(bytes)) throw new RequestError(415, "Ce PNG ne peut pas être utilisé comme curseur.");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const image = Array.from(digest.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
    await storage().put(objectKey(code, owner.id), bytes, { customMetadata: { image } });
    return Response.json({ image }, { headers: privateHeaders });
  } catch (error) {
    return fail(error);
  }
}

export async function GET(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const query = new URL(request.url).searchParams;
    const id = query.get("id") || "";
    const image = query.get("v") || "";
    if (!/^[a-f0-9-]{36}$/.test(id) || !cursorImageId.test(image)) return new Response(null, { status: 404, headers: privateHeaders });
    const owner = await getDb().select({ id: members.cursorId }).from(members).where(and(
      eq(members.code, code), eq(members.cursorId, id), eq(members.cursorShared, true),
      eq(members.cursorImage, image), gt(members.seenAt, Date.now() - presenceWindow),
    )).get();
    if (!owner) return new Response(null, { status: 404, headers: privateHeaders });
    const object = await storage().get(objectKey(code, id));
    if (object?.customMetadata?.image !== image) return new Response(null, { status: 404, headers: privateHeaders });
    return new Response(object.body, { headers: {
      "Cache-Control": "private, max-age=300",
      "Content-Type": "image/png",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) {
    return fail(error);
  }
}
