import { and, eq, gt, isNull, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { directSignals, members } from "@/db/schema";
import { directIdPattern, type DirectFile } from "@/lib/direct-media";
import type { Clip } from "@/lib/projection";
import { fail, getRoom, readInput, RequestError, sessionToken, updateRoom } from "@/lib/rooms";

type Context = { params: Promise<{ code: string }> };
const headers = { "Cache-Control": "private, no-store" };
let cleanupAfter = 0;

async function address(code: string, token: string) {
  const db = getDb();
  const owner = and(eq(members.code, code), eq(members.token, token), gt(members.seenAt, 0));
  const member = await db.select({ id: members.directId }).from(members).where(owner).get();
  if (!member) throw new RequestError(403, "Rejoins le salon pour utiliser le partage direct.");
  if (member.id) return member.id;
  const id = crypto.randomUUID().replace(/-/g, "");
  const created = await db.update(members).set({ directId: id }).where(and(owner, isNull(members.directId)))
    .returning({ id: members.directId }).get();
  const resolved = created ?? await db.select({ id: members.directId }).from(members).where(owner).get();
  if (!resolved?.id) throw new RequestError(403, "La session n’est plus active.");
  return resolved.id;
}

function isFilm(entry: unknown): entry is DirectFile {
  if (!entry || typeof entry !== "object") return false;
  const film = entry as Partial<DirectFile>;
  return typeof film.id === "string" && directIdPattern.test(film.id) && typeof film.name === "string" &&
    film.name.trim().length > 0 && film.name.length <= 150 && typeof film.size === "number" &&
    Number.isSafeInteger(film.size) && film.size > 0 && typeof film.duration === "number" &&
    Number.isFinite(film.duration) && film.duration > 0 && film.duration <= 43200 && typeof film.audio === "boolean" &&
    (film.audioTracks === undefined || Array.isArray(film.audioTracks) && film.audioTracks.length <= 96 &&
      film.audioTracks.every((track, index) => track?.id === index && typeof track.default === "boolean" &&
        typeof track.label === "string" && track.label.length > 0 && track.label.length <= 80)) &&
    (film.subtitles === undefined || Array.isArray(film.subtitles) && film.subtitles.length <= 64 &&
      film.subtitles.every((label) => typeof label === "string" && label.length > 0 && label.length <= 80)) &&
    (film.bitmapSubtitles === undefined || Array.isArray(film.bitmapSubtitles) && film.bitmapSubtitles.length <= 64 &&
      film.bitmapSubtitles.every((index) => typeof index === "number" && Number.isSafeInteger(index) &&
        index >= 0 && index < (film.subtitles?.length ?? 0))) &&
    (film.quality === undefined || film.quality === 1080) &&
    (film.hdrToSdr === undefined || typeof film.hdrToSdr === "boolean");
}

export async function GET(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const self = await address(code, sessionToken(request));
    const url = new URL(request.url);
    const clip = url.searchParams.get("clip");
    if (!clip || !directIdPattern.test(clip)) return Response.json({ self, signals: [] }, { headers });
    const raw = Number(url.searchParams.get("after"));
    const after = Number.isSafeInteger(raw) && raw >= 0 ? raw : 0;
    const signals = await getDb().select({
      id: directSignals.id, sender: directSignals.sender, type: directSignals.type, sdp: directSignals.sdp,
    }).from(directSignals).where(and(eq(directSignals.code, code), eq(directSignals.recipient, self), eq(directSignals.clip, clip),
      gt(directSignals.id, after), gt(directSignals.at, Date.now() - 120_000))).orderBy(directSignals.id).limit(30);
    return Response.json({ self, signals }, { headers });
  } catch (error) { return fail(error); }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const token = sessionToken(request);
    const sender = await address(code, token);
    const data = await readInput(request, 320_000);
    if (data.action === "publish") {
      if (!Array.isArray(data.files) || !data.files.length || data.files.length > 20 || !data.files.every(isFilm) ||
          new Set(data.files.map((film: DirectFile) => film.id)).size !== data.files.length) {
        throw new RequestError(400, "Sélection vidéo invalide.");
      }
      const clips: Clip[] = data.files.map((film: DirectFile) => ({
        key: film.id, id: film.id, title: film.name.trim(), start: 0, by: "", votes: [],
        direct: { owner: sender, duration: film.duration, audio: film.audio,
          audioTracks: film.audioTracks?.map(({ id, label, default: preferred }) => ({ id, label, default: preferred })),
          subtitles: film.subtitles, bitmapSubtitles: film.bitmapSubtitles, quality: film.quality, hdrToSdr: film.hdrToSdr },
      }));
      return Response.json(await updateRoom(code, token, { action: "add-direct" }, clips), { headers });
    }
    const { recipient, type, sdp, clip } = data;
    if (data.action !== "signal" || typeof recipient !== "string" || !directIdPattern.test(recipient) ||
        typeof clip !== "string" || !directIdPattern.test(clip) || (type !== "offer" && type !== "answer") ||
        typeof sdp !== "string" || !sdp.startsWith("v=0") || sdp.length > 30_000) {
      throw new RequestError(400, "Signal de connexion invalide.");
    }
    const current = (await getRoom(code, token)).state.current;
    if (current?.key !== clip || !current.direct ||
        (type === "offer" ? recipient !== current.direct.owner : sender !== current.direct.owner)) {
      throw new RequestError(409, "Cette vidéo n’est plus en cours dans le salon.");
    }
    const db = getDb();
    const target = await db.select({ id: members.directId }).from(members)
      .where(and(eq(members.code, code), eq(members.directId, recipient), gt(members.seenAt, 0))).get();
    if (!target || recipient === sender) throw new RequestError(404, "L’autre lecteur a quitté le salon.");
    const now = Date.now();
    if (now > cleanupAfter) {
      cleanupAfter = now + 60_000;
      await db.delete(directSignals).where(lt(directSignals.at, now - 120_000));
    }
    await db.insert(directSignals).values({ code, sender, recipient, clip, type, sdp, at: now });
    return new Response(null, { status: 204, headers });
  } catch (error) { return fail(error); }
}
