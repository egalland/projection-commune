import { env } from "cloudflare:workers";
import { and, eq, gt, isNull, lte, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { films, members } from "@/db/schema";
import { filmLifetime, filmPartSize, filmType, maxFilmSize, mediaPath } from "./film-format";
import { RequestError, updateRoom } from "./rooms";

type Film = typeof films.$inferSelect;
const filmId = /^[a-f0-9]{32}$/;
const noCache = { "Cache-Control": "private, no-store" };
const maxFilms = 3;
let nextCleanup = 0;

function bucket() {
  if (!env.BUCKET) throw new RequestError(503, "Le stockage vidéo n’est pas encore disponible.");
  return env.BUCKET;
}

function objectKey(code: string, id: string) {
  return `room-films/${code}/${id}`;
}

async function member(code: string, token: string, byCookie = false) {
  const entry = await getDb().select({ mediaToken: members.mediaToken }).from(members)
    .where(and(eq(members.code, code), eq(byCookie ? members.mediaToken : members.token, token), gt(members.seenAt, 0))).get();
  if (!entry) throw new RequestError(403, "Rejoins le salon pour accéder à cette vidéo.");
  return entry;
}

async function getFilm(code: string, id: string) {
  if (!filmId.test(id)) throw new RequestError(404, "Fichier introuvable.");
  const film = await getDb().select().from(films).where(and(eq(films.code, code), eq(films.id, id))).get();
  if (!film) throw new RequestError(404, "Fichier introuvable.");
  if (film.expiresAt <= Date.now()) throw new RequestError(410, "La durée de partage de ce fichier est terminée.");
  return film;
}

async function discard(film: Film) {
  const storage = bucket();
  const key = objectKey(film.code, film.id);
  if (!film.ready) await storage.resumeMultipartUpload(key, film.uploadId).abort().catch(() => {});
  await storage.delete(key);
  await getDb().delete(films).where(eq(films.id, film.id));
}

export async function cleanFilms() {
  const now = Date.now();
  if (!env.BUCKET || now < nextCleanup) return;
  nextCleanup = now + 60_000;
  try {
    const expired = await getDb().select().from(films).where(lte(films.expiresAt, now)).limit(12);
    await Promise.allSettled(expired.map(discard));
  } catch (error) {
    console.error("Nettoyage des films expirés", error);
  }
}

export async function startFilm(code: string, token: string, input: Record<string, unknown>) {
  await member(code, token);
  const filename = typeof input.name === "string" ? input.name.replace(/[\u0000-\u001f]/g, " ").trim() : "";
  const mime = filmType(filename);
  if (!mime) throw new RequestError(415, "Choisis une vidéo MP4 ou WebM.");
  const title = filename.slice(0, 150);
  const size = input.size;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 12 || size > maxFilmSize) {
    throw new RequestError(413, "Le fichier doit faire au maximum 2 Gio.");
  }
  await cleanFilms();
  const storage = bucket();
  const id = crypto.randomUUID().replace(/-/g, "");
  const upload = await storage.createMultipartUpload(objectKey(code, id), { httpMetadata: { contentType: mime } });
  const now = Date.now();
  try {
    const row = await getDb().get<{ id: string }>(sql`
      insert into films (id, code, owner, title, mime, size, upload_id, expires_at, ready)
      select ${id}, ${code}, ${token}, ${title}, ${mime}, ${size}, ${upload.uploadId}, ${now + filmLifetime}, 0
      where (select count(*) from films where code = ${code} and expires_at > ${now}) < ${maxFilms}
      returning id
    `);
    if (!row) throw new RequestError(409, "Ce salon peut partager jusqu’à trois fichiers à la fois.");
  } catch (error) {
    await upload.abort().catch(() => {});
    throw error;
  }
  return { id };
}

async function ownedFilm(code: string, id: string, token: string) {
  await member(code, token);
  const film = await getFilm(code, id);
  if (film.owner !== token) throw new RequestError(403, "Seule la personne qui envoie le fichier peut terminer son transfert.");
  return film;
}

function matchesHeader(data: ArrayBuffer, mime: string) {
  const bytes = new Uint8Array(data);
  return mime === "video/mp4"
    ? bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
    : bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
}

export async function putFilmPart(code: string, id: string, token: string, request: Request) {
  const film = await ownedFilm(code, id, token);
  const number = Number(new URL(request.url).searchParams.get("part"));
  const parts = Math.ceil(film.size / filmPartSize);
  if (film.ready || !Number.isInteger(number) || number < 1 || number > parts) {
    throw new RequestError(409, "Ce segment ne peut pas être envoyé.");
  }
  const expected = Math.min(filmPartSize, film.size - (number - 1) * filmPartSize);
  if (Number(request.headers.get("Content-Length")) !== expected) throw new RequestError(413, "Taille du segment invalide.");
  const body = await request.arrayBuffer();
  if (body.byteLength !== expected) throw new RequestError(413, "Le segment est incomplet.");
  if (number === 1 && !matchesHeader(body, film.mime)) throw new RequestError(415, "Ce fichier ne contient pas une vidéo reconnue.");
  return bucket().resumeMultipartUpload(objectKey(code, id), film.uploadId).uploadPart(number, body);
}

export async function finishFilm(code: string, id: string, token: string, input: Record<string, unknown>) {
  const film = await ownedFilm(code, id, token);
  let expiresAt = film.expiresAt;
  if (!film.ready) {
    const list = input.parts;
    if (!Array.isArray(list) || list.length !== Math.ceil(film.size / filmPartSize) ||
      !list.every((part, index) => part?.partNumber === index + 1 && typeof part.etag === "string" && /^[\x21-\x7e]{1,512}$/.test(part.etag))) {
      throw new RequestError(400, "La liste des segments transférés est invalide.");
    }
    const storage = bucket();
    const key = objectKey(code, id);
    const object = await storage.head(key) ?? await storage.resumeMultipartUpload(key, film.uploadId).complete(list);
    if (object.size !== film.size) {
      await discard(film);
      throw new RequestError(409, "Le fichier transféré est incomplet.");
    }
    expiresAt = Date.now() + filmLifetime;
    await getDb().update(films).set({ ready: true, expiresAt }).where(eq(films.id, id));
  }
  return updateRoom(code, token, { action: "add-file" }, { key: id, id, title: film.title, start: 0, by: "", votes: [], file: { expiresAt } });
}

export async function cancelFilm(code: string, id: string, token: string) {
  const film = await ownedFilm(code, id, token);
  if (film.ready) throw new RequestError(409, "Le transfert est déjà terminé.");
  await discard(film);
}

export async function filmAccess(code: string, id: string, token: string) {
  const own = await member(code, token);
  const film = await getFilm(code, id);
  if (!film.ready) throw new RequestError(404, "Ce fichier est encore en cours d’envoi.");
  let ticket = own.mediaToken;
  if (!ticket) {
    const db = getDb();
    const generated = crypto.randomUUID().replace(/-/g, "");
    await db.update(members).set({ mediaToken: generated })
      .where(and(eq(members.code, code), eq(members.token, token), isNull(members.mediaToken)));
    ticket = (await member(code, token)).mediaToken;
  }
  if (!ticket) throw new RequestError(403, "Impossible d’autoriser le lecteur.");
  const cookie = `projection-media=${ticket}; Path=${mediaPath(code)}; Max-Age=86400; HttpOnly; Secure; SameSite=Strict`;
  return Response.json({ url: mediaPath(code, id) }, { headers: { ...noCache, "Set-Cookie": cookie } });
}

function byteRange(value: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end) return null;
  return { offset: start, length: end - start + 1 };
}

export async function streamFilm(code: string, id: string, request: Request) {
  const ticket = request.headers.get("Cookie")?.match(/(?:^|;\s*)projection-media=([a-f0-9]{32})(?:;|$)/)?.[1];
  if (!ticket) throw new RequestError(403, "Accès au fichier réservé aux participants.");
  await member(code, ticket, true);
  const film = await getFilm(code, id);
  if (!film.ready) throw new RequestError(404, "Fichier indisponible.");
  const value = request.headers.get("Range");
  const range = value ? byteRange(value, film.size) : null;
  const headers = new Headers({ ...noCache, "Accept-Ranges": "bytes", "Content-Type": film.mime,
    "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" });
  if (value && !range) {
    headers.set("Content-Range", `bytes */${film.size}`);
    return new Response(null, { status: 416, headers });
  }
  if (range) headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${film.size}`);
  headers.set("Content-Length", String(range?.length ?? film.size));
  if (request.method === "HEAD") return new Response(null, { status: range ? 206 : 200, headers });
  const object = await bucket().get(objectKey(code, id), range ? { range } : undefined);
  if (!object) throw new RequestError(404, "Fichier indisponible.");
  return new Response(object.body, { status: range ? 206 : 200, headers });
}
