import { env } from "cloudflare:workers";
import { and, eq, gt, inArray, lte } from "drizzle-orm";
import { getDb } from "@/db";
import { effectImages, effects, members } from "@/db/schema";
import { effectGifBytes, effectImageDimensions, effectImageId, effectStillBytes, validEffectAspect } from "./effect-image";
import { presenceWindow } from "./room-signals";
import { RequestError } from "./rooms";

const lifetime = 60 * 60 * 1000;
const key = (id: string) => `room-effect-images/${id}`;
let nextCleanup = 0;

function bucket() {
  if (!env.BUCKET) throw new RequestError(503, "Le stockage des effets est indisponible.");
  return env.BUCKET;
}

function activeMember(code: string, token: string) {
  return and(eq(members.code, code), eq(members.token, token), gt(members.seenAt, Date.now() - presenceWindow));
}

async function readFileBytes(request: Request, limit: number) {
  const oversized = () => new RequestError(413, "Le fichier est trop lourd pour cet effet.");
  if (!request.body) throw new RequestError(400, "Le fichier est vide.");
  const length = Number(request.headers.get("Content-Length"));
  if (length > limit) throw oversized();
  const bytes = new Uint8Array(length > 0 ? length : limit);
  const reader = request.body.getReader();
  let offset = 0;
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      if (part.value.length + offset > bytes.length) {
        await reader.cancel();
        throw oversized();
      }
      bytes.set(part.value, offset);
      offset += part.value.length;
    }
  } finally { reader.releaseLock(); }
  return bytes.subarray(0, offset);
}

export async function uploadEffectImage(code: string, token: string, request: Request) {
  const db = getDb();
  const own = await db.select({ code: members.code }).from(members).where(activeMember(code, token)).get();
  if (!own) throw new RequestError(403, "Rejoins le salon pour envoyer une image.");
  const type = request.headers.get("Content-Type") || "";
  const bytes = await readFileBytes(request, type === "image/gif" ? effectGifBytes : effectStillBytes);
  const size = effectImageDimensions(bytes, type);
  const aspect = Number(request.headers.get("X-Effect-Aspect"));
  if (!size || !validEffectAspect(aspect) || Math.abs(size.width - size.height * aspect) > Math.max(1, aspect)) {
    throw new RequestError(415, "Cette image ne peut pas être utilisée comme effet.");
  }

  const id = crypto.randomUUID().replace(/-/g, "");
  const now = Date.now();
  const storage = bucket();
  // Retire previous files quickly, leaving in-flight bursts time to finish.
  const owner = and(eq(effectImages.code, code), eq(effectImages.owner, token));
  const recent = await db.select({ id: effectImages.id }).from(effectImages)
    .where(and(owner, gt(effectImages.expiresAt, now))).limit(10);
  if (recent.length >= 10) throw new RequestError(429, "Trop de fichiers différents. Réessaie dans un instant.");
  await storage.put(key(id), bytes, { httpMetadata: { contentType: type }, customMetadata: { aspect: String(aspect) } });
  try {
    await db.batch([
      db.update(effectImages).set({ expiresAt: now + 15_000 }).where(and(owner, gt(effectImages.expiresAt, now + 15_000))),
      db.insert(effectImages).values({ id, code, owner: token, expiresAt: now + lifetime }),
    ]);
  } catch (error) {
    await storage.delete(key(id));
    throw error;
  }
  return { id };
}

export async function downloadEffectImage(code: string, token: string, id: string) {
  const missing = () => new RequestError(404, "Cet effet n’est plus disponible.");
  if (!effectImageId.test(id)) throw missing();
  // The ID alone never grants access. Only fetch images actually sent in this room.
  const visible = await getDb().select({ id: effects.id }).from(effects)
    .innerJoin(members, eq(members.code, effects.code))
    .where(and(activeMember(code, token), eq(effects.image, id), gt(effects.at, Date.now() - 10_000))).get();
  if (!visible) throw missing();
  const file = await bucket().get(key(id));
  if (!file?.httpMetadata?.contentType || !file.customMetadata?.aspect) throw missing();
  return new Response(file.body, { headers: {
    "Content-Type": file.httpMetadata.contentType, "X-Effect-Aspect": file.customMetadata.aspect,
    "Cache-Control": "private, max-age=300, immutable", Vary: "X-Projection-Session",
    "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
  } });
}

export async function cleanEffectImages() {
  const now = Date.now();
  if (!env.BUCKET || now < nextCleanup) return;
  nextCleanup = now + 60_000;
  try {
    const db = getDb();
    const expired = await db.select({ id: effectImages.id }).from(effectImages).where(lte(effectImages.expiresAt, now)).limit(50);
    if (!expired.length) return;
    const ids = expired.map(({ id }) => id);
    await env.BUCKET.delete(ids.map(key));
    await db.delete(effectImages).where(inArray(effectImages.id, ids));
  } catch (error) { console.error("Nettoyage des images des effets", error); }
}
