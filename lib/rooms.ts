import { and, desc, eq, gt, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { members, rooms } from "@/db/schema";
import { directoryLifetime, presenceWindow, type ActiveRoom } from "./room-signals";
import { defaultSettings, filterPlaylist, orderedPlaylist, platforms, playlistSorts, sameSettings, type PlaylistSettings } from "./playlist";
import { availableRates, clipSources, clipStream, disneyLink, fileRates, needsYoutubeMetadata, needsYoutubeTitle, netflixLink, nextPlaylistClip, playlistLimit, positionAt,
  primeVideoLink, reactions, streamingFallbackTitle, streamingLabels, twitchLink, twitchVideoLimit, videoId, videoLink,
  youtubeFallbackTitle, youtubeTitleBatch, type Clip, type Salon, type Snapshot, type StreamingProvider } from "./projection";

export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const roomFields = { code: rooms.code, host: rooms.host, version: rooms.version, state: rooms.state, listed: rooms.listed };
type RoomRow = Pick<typeof rooms.$inferSelect, keyof typeof roomFields>;

export function fail(error: unknown) {
  if (!(error instanceof RequestError)) console.error(error);
  return Response.json(
    { error: error instanceof RequestError ? error.message : "Le salon est momentanément indisponible." },
    { status: error instanceof RequestError ? error.status : 500, headers: { "Cache-Control": "no-store" } },
  );
}

export function sessionToken(request: Request) {
  const token = request.headers.get("X-Projection-Session") || "";
  if (!/^[a-f0-9]{32}$/.test(token)) throw new RequestError(401, "Session manquante. Recharge la page.");
  return token;
}

export async function readInput(request: Request, limit = 4096): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.includes("application/json")) throw new RequestError(400, "Requête invalide.");
  if (!request.body) throw new RequestError(400, "Requête invalide.");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new RequestError(413, "Le contenu est trop long.");
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try {
    const data: unknown = JSON.parse(text);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
    return data as Record<string, unknown>;
  } catch {
    throw new RequestError(400, "Requête invalide.");
  }
}

function label(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, limit) : "";
}

async function roomRow(code: string) {
  if (!/^[a-f0-9]{12}$/.test(code)) throw new RequestError(404, "Ce salon est introuvable.");
  const row = await getDb().select(roomFields).from(rooms).where(eq(rooms.code, code)).get();
  if (!row) throw new RequestError(404, "Ce salon est introuvable.");
  return row;
}

function youtubeClip(clip: Clip) {
  return !clip.file && !clip.direct && !clipStream(clip) && !clip.twitch;
}

function rememberPlayback(state: Salon) {
  const clip = state.current;
  if (!state.playback.playing || !clip) return;
  if (youtubeClip(clip) && videoId.test(clip.id) && !state.watchedYoutubeIds.includes(clip.id)) {
    state.watchedYoutubeIds.push(clip.id);
  }
  if (!clip.played) {
    if (state.playlistSettings.status === "unplayed" && filterPlaylist([clip], state.playlistSettings).length) {
      state.unplayedCursor = clip.key;
    }
    updateClip(state, clip.key, { played: true });
  }
}

function readPlaylistSettings(input: unknown): PlaylistSettings {
  const invalid = () => new RequestError(400, "Filtres de playlist invalides.");
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid();
  const values = input as Record<string, unknown>;
  const settings = { ...defaultSettings };
  for (const key of Object.keys(settings) as (keyof PlaylistSettings)[]) {
    const value = values[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.length > (key === "channel" ? 120 : key === "by" ? 28 : 100)) throw invalid();
    Object.assign(settings, { [key]: value.trim() });
  }
  if (!Object.hasOwn(playlistSorts, settings.sort) ||
    settings.source && !Object.hasOwn(clipSources, settings.source) ||
    settings.platform && !Object.hasOwn(platforms, settings.platform) ||
    !["", "played", "unplayed"].includes(settings.status)) throw invalid();
  return settings;
}

function playlistView(state: Salon) {
  const ordered = orderedPlaylist(state.playlist, state.playlistSettings.sort);
  const visible = filterPlaylist(ordered, state.playlistSettings);
  const current = state.current?.key;
  // A started clip leaves the unplayed list. Continue after its original slot.
  if (current && state.unplayedCursor === current) {
    const index = ordered.findIndex(clip => clip.key === current);
    const remaining = new Set(ordered.slice(index + 1).map(clip => clip.key));
    return { ordered, visible, next: visible.find(clip => remaining.has(clip.key)) };
  }
  return { ordered, visible, next: nextPlaylistClip(visible, current) };
}

function canControlPlayback(state: Salon, host: boolean) {
  return host || state.control === "all" || Boolean(state.current?.file || state.current?.direct || state.current?.twitch || clipStream(state.current));
}

function streamingAction(action: unknown): StreamingProvider | undefined {
  const provider = typeof action === "string" ? /^(prime|netflix|disney)-(?:add|episode|playback|info)$/.exec(action)?.[1] : undefined;
  return provider === "prime" || provider === "netflix" || provider === "disney" ? provider : undefined;
}

function updateClip(state: Salon, key: string, updates: Partial<Clip>) {
  const patch = (entry: Clip) => entry.key === key ? { ...entry, ...updates } : entry;
  if (state.current) state.current = patch(state.current);
  state.playlist = state.playlist.map(patch);
  state.queue = state.queue.map(patch);
  state.history = state.history.map(patch);
}

function parseState(raw: string): Salon {
  const state: Salon = JSON.parse(raw);
  state.playback.rate ??= 1;
  state.rates ??= [1];
  if (state.current?.twitch?.kind === "video") state.rates = fileRates;
  state.preferredRate ??= 1;
  state.watchedYoutubeIds ??= [];
  state.playlistSettings ??= { ...defaultSettings };
  const now = Date.now();
  const available = (clip: Clip) => !clip.file || clip.file.expiresAt > now;
  state.queue = state.queue.filter(available);
  const existing = new Map<string, Clip>();
  const past = state.playlist ?? state.history.slice().reverse();
  for (const clip of past) if (available(clip)) existing.set(clip.key, clip);
  if (state.current && available(state.current)) existing.set(state.current.key, state.current);
  for (const clip of state.queue) existing.set(clip.key, clip);
  const youtube = new Map<string, Clip>();
  for (const clip of existing.values()) {
    if (youtubeClip(clip) && (!youtube.has(clip.id) || state.current?.key === clip.key)) youtube.set(clip.id, clip);
  }
  const visible = new Set<string>();
  state.playlist = [...existing.values()].flatMap((clip) => {
    if (!youtubeClip(clip)) return [clip];
    if (visible.has(clip.id)) return [];
    visible.add(clip.id);
    return [youtube.get(clip.id)!];
  });
  // Old rooms only recorded the current order and the YouTube videos actually started.
  const watched = new Set(state.watchedYoutubeIds);
  state.playlist.forEach((clip, index) => {
    clip.addedOrder ??= index + 1;
    if (youtubeClip(clip) && watched.has(clip.id)) clip.played = true;
    if (clip.twitch?.kind === "live") clip.channel ??= clip.id;
  });
  const retained = new Map(state.playlist.map(clip => [clip.key, clip]));
  if (state.current) state.current = retained.get(state.current.key) ?? state.current;
  state.queue = state.queue.filter(clip => retained.has(clip.key) && clip.key !== state.current?.key)
    .map(clip => retained.get(clip.key)!);
  rememberPlayback(state);
  return state;
}

async function snapshot(room: RoomRow, token: string, state: Salon): Promise<Snapshot> {
  const now = Date.now();
  const people = await getDb().select({ name: members.name, token: members.token })
    .from(members).where(and(eq(members.code, room.code), or(gt(members.seenAt, now - presenceWindow), eq(members.token, token))))
    .orderBy(desc(members.seenAt)).limit(50);
  const own = people.find((person) => person.token === token);
  if (!own) throw new RequestError(403, "Rejoins le salon pour continuer.");
  const host = room.host === token;
  const { ordered, visible, next } = playlistView(state);
  const queued = new Set(state.queue.map(clip => clip.key));
  const stripVotes = (clip: Clip) => ({ ...clip, votes: clip.votes.map(() => "") });
  return {
    code: room.code, now: Date.now(), version: room.version, host,
    canControl: canControlPlayback(state, host),
    people: people.filter((person) => person.token === token || Boolean(person.name)).map((person) => ({
      name: person.name, host: room.host === person.token, me: person.token === token,
    })),
    listed: room.listed === true,
    playlistKeys: visible.map(clip => clip.key),
    nextPlaylistKey: next?.key ?? null,
    voted: state.playlist.filter((clip) => clip.votes.includes(token)).map((clip) => clip.key),
    state: {
      ...state,
      current: state.current && stripVotes(state.current),
      queue: ordered.filter(clip => queued.has(clip.key)).map(stripVotes),
      playlist: ordered.map(stripVotes),
      history: state.history.map(stripVotes),
      reactions: state.reactions.filter((reaction) => reaction.at > now - 8500),
    },
  };
}

export async function createRoom(token: string, input: Record<string, unknown>) {
  const title = label(input.title, 60) || "Mon salon";
  const name = label(input.name, 28);
  if (!name) throw new RequestError(400, "Choisis un pseudo pour entrer.");
  const db = getDb();
  const now = Date.now();
  const code = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const state: Salon = {
    title, current: null, playback: { position: 0, playing: false, changed: now, rate: 1 },
    queue: [], playlist: [], playlistSettings: { ...defaultSettings }, history: [], watchedYoutubeIds: [], messages: [], reactions: [], control: "all", preferredRate: 1, rates: [1],
  };
  const room = { code, host: token, version: 1, state: JSON.stringify(state), updatedAt: now, activeAt: now, listed: input.listed === true };
  await db.batch([
    db.insert(rooms).values(room),
    db.insert(members).values({ code, token, name, seenAt: now }),
  ]);
  return snapshot(room, token, state);
}

export async function listRooms(now = Date.now()): Promise<ActiveRoom[]> {
  const cutoff = now - directoryLifetime;
  const viewers = sql<number>`(select count(*) from ${members} as present
    where present.code = "rooms"."code" and present.seen_at > ${now - presenceWindow})`;
  const result = await getDb().select({
    code: rooms.code, title: sql<string>`json_extract(${rooms.state}, '$.title')`, activeAt: rooms.activeAt, viewers,
  }).from(rooms).where(and(eq(rooms.listed, true), gt(rooms.activeAt, cutoff))).orderBy(desc(viewers), desc(rooms.activeAt));
  return result.flatMap((room) => room.activeAt === null ? [] : [{ ...room, activeAt: room.activeAt }]);
}

export async function getRoom(code: string, token: string) {
  const room = await roomRow(code);
  const state = parseState(room.state);
  return snapshot(room, token, state);
}

type YoutubeMetadata = { title: string; channel: string };

async function getYoutubeMetadata(id: string): Promise<YoutubeMetadata> {
  try {
    const watch = `https://www.youtube.com/watch?v=${id}`;
    const result = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, { signal: AbortSignal.timeout(3500) });
    if (result.ok) {
      const metadata = await result.json<{ title?: string; author_name?: string }>();
      return { title: label(metadata.title, 160), channel: label(metadata.author_name, 120) };
    }
  } catch {
    // Keep the existing label and allow a later lookup.
  }
  return { title: "", channel: "" };
}

async function clipFor(input: unknown, name: string, action: unknown, titleInput: unknown, channelInput: unknown): Promise<Clip> {
  const provider = streamingAction(action);
  const twitchExtension = action === "twitch-add";
  if (typeof input === "string" && action !== "playlist-add" && !twitchExtension) {
    const parsers = { prime: primeVideoLink, netflix: netflixLink, disney: disneyLink };
    for (const service of provider ? [provider] : ["prime", "netflix", "disney"] as const) {
      const link = parsers[service](input);
      if (link) return {
        id: link.id, [service]: { url: link.url }, start: 0, key: crypto.randomUUID(), by: name, votes: [],
        title: label(titleInput, 160) || ("title" in link ? label(link.title, 160) : "") || streamingFallbackTitle(service, link.id),
      };
    }
  }
  if (provider) throw new RequestError(400, `Colle le lien d’un titre ${streamingLabels[provider]}.`);
  const twitch = (action === "add" || twitchExtension) && typeof input === "string" ? twitchLink(input) : null;
  if (twitchExtension && twitch?.twitch.kind !== "video") throw new RequestError(400, "Ouvre une rediffusion Twitch pour l’ajouter.");
  if (twitch) return {
    ...twitch, key: crypto.randomUUID(), by: name, votes: [],
    channel: twitch.twitch.kind === "live" ? twitch.id : twitchExtension && label(channelInput, 120) || undefined,
    title: twitchExtension && label(titleInput, 160)
      || (twitch.twitch.kind === "live" ? `Twitch · ${twitch.id}` : `Rediffusion Twitch · ${twitch.id}`),
  };
  const video = typeof input === "string" ? videoLink(input) : null;
  if (!video) throw new RequestError(400, "Colle un lien YouTube, Twitch, Prime Video, Netflix ou Disney+.");
  const metadata = await getYoutubeMetadata(video.id);
  const title = metadata.title || action === "playlist-add" && label(titleInput, 160) || youtubeFallbackTitle(video.id);
  const channel = metadata.channel || action === "playlist-add" && label(channelInput, 120) || undefined;
  return { ...video, key: crypto.randomUUID(), title, channel, by: name, votes: [] };
}

function newClip(id: string, name: string): Clip {
  return { id, key: crypto.randomUUID(), title: youtubeFallbackTitle(id), start: 0, by: name, votes: [], source: "youtube-playlist" };
}

function loadClip(state: Salon, clip: Clip | null, now: number, playing: boolean) {
  if (state.current) {
    const previous = state.current;
    state.history = [previous, ...state.history.filter((entry) => entry.key !== previous.key)].slice(0, 24);
  }
  delete state.unplayedCursor;
  const service = clipStream(clip)?.provider;
  state.streamSession = service ? {
    started: now, previousKey: state.current?.[service] ? state.current.key : undefined,
  } : undefined;
  state.current = clip;
  const twitchVod = clip?.twitch?.kind === "video";
  state.rates = clip?.file || clip?.direct || twitchVod ? fileRates : [1];
  const rate = !twitchVod && state.rates.includes(state.preferredRate) ? state.preferredRate : 1;
  state.playback = { position: clip?.start || 0, playing: Boolean(clip && !clipStream(clip) && playing), changed: now, rate };
}

function apply(state: Salon, input: Record<string, unknown>, token: string, name: string, host: boolean,
  clip?: Clip, direct?: Clip[], titles?: Map<string, YoutubeMetadata>) {
  const now = Math.max(Date.now(), state.playback.changed + 1);
  const provider = streamingAction(input.action);
  const stream = clipStream(state.current);
  const twitchLive = state.current?.twitch?.kind === "live";
  const twitchVod = state.current?.twitch?.kind === "video" ? state.current.twitch : null;
  const positionLimit = twitchVod ? twitchVod.duration ?? twitchVideoLimit : stream?.duration ?? 43200;
  const canControl = canControlPlayback(state, host);
  const requiresControl = ["playback", "rate", "next", "take", "move", "reorder", "playlist-settings", "remove", "playlist-remove", "end"].includes(String(input.action))
    || provider && (input.action === `${provider}-playback` || input.action === `${provider}-episode`);
  if (requiresControl && !canControl) throw new RequestError(403, "Seul l’hôte pilote la lecture.");
  const key = input.action === "playlist-remove"
    ? state.playlist.find((entry) => youtubeClip(entry) && entry.id === input.video)?.key
    : input.key;
  const index = state.queue.findIndex((entry) => entry.key === key);
  const playlistIndex = state.playlist.findIndex((entry) => entry.key === key);
  const containsVideo = (id: string) => state.playlist.some((entry) => youtubeClip(entry) && entry.id === id);
  const containsTwitch = (video: Clip) => state.playlist.some((entry) => entry.twitch?.kind === video.twitch?.kind && entry.id === video.id);
  function rememberClips(clips: Clip[]) {
    if (state.playlist.length + clips.length > playlistLimit) throw new RequestError(409, "La playlist est pleine.");
    let order = state.playlist.reduce((max, entry) => Math.max(max, entry.addedOrder ?? 0), 0);
    for (const entry of clips) {
      entry.addedOrder = ++order;
      entry.played = youtubeClip(entry) && state.watchedYoutubeIds.includes(entry.id);
    }
    state.playlist.push(...clips);
  }
  switch (input.action) {
    case "playlist-settings": {
      const settings = readPlaylistSettings(input.settings);
      if (sameSettings(settings, state.playlistSettings)) return false;
      if (input.baseSettings !== undefined && !sameSettings(readPlaylistSettings(input.baseSettings), state.playlistSettings)) {
        throw new RequestError(409, "La sélection du salon a changé. Rouvre les filtres pour la modifier.");
      }
      delete state.unplayedCursor;
      state.playlistSettings = settings;
      break;
    }
    case "add-direct": {
      if (!direct?.length) throw new RequestError(400, "Aucun fichier sélectionné.");
      const alreadyAdded = new Set([state.current, ...state.playlist, ...state.history].map((entry) => entry?.key));
      const fresh = direct.filter((entry) => !alreadyAdded.has(entry.key));
      if (!fresh.length) return false;
      if (state.queue.length + fresh.length - 1 > 50) throw new RequestError(409, "La file contient déjà 50 vidéos.");
      rememberClips(fresh);
      loadClip(state, fresh.shift()!, now, false);
      state.queue.unshift(...fresh);
      break;
    }
    case "playlist-add":
    case "twitch-add":
      if (!clip || (clip.twitch ? containsTwitch(clip) : containsVideo(clip.id))) return false;
      if (state.queue.length >= 50) throw new RequestError(409, "La file contient déjà 50 vidéos.");
      clip.source = "extension";
      rememberClips([clip]);
      state.queue.push(clip);
      break;
    case "prime-episode":
    case "netflix-episode":
    case "disney-episode": {
      // Rechecked on every optimistic write retry, including concurrent native "next" clicks.
      if (!provider || !state.current || stream?.provider !== provider || key !== state.current.key
        || input.started !== state.streamSession?.started) return false;
      let candidate = clip;
      if (provider === "prime" && input.manual === true) {
        const fresh = crypto.randomUUID();
        candidate = { key: fresh, id: `manual-${fresh}`, title: label(input.title, 160) || "Épisode Prime Video",
          by: name, start: 0, votes: [], prime: { manual: true, url: "https://www.primevideo.com/" } };
      }
      if (!candidate || !candidate[provider]) throw new RequestError(400, "Lien de lecture manquant.");
      const { id } = candidate;
      const target = candidate[provider].url;
      if (provider === "netflix" && !target.startsWith("https://www.netflix.com/watch/") ||
          provider === "disney" && !target.startsWith("https://www.disneyplus.com/play/")) {
        throw new RequestError(400, "Ouvre le lecteur de l’épisode avant de le partager.");
      }
      const existing = state.playlist.find(entry => entry[provider] && entry.id === id);
      if (existing?.key === key) return false;
      if (existing) {
        // Preserve votes, ordering, duration and attribution when the episode was already queued.
        const media = { ...existing[provider], url: target };
        updateClip(state, existing.key, { [provider]: media });
        state.queue = state.queue.filter(entry => entry.key !== existing.key);
        candidate = { ...existing, [provider]: media };
      } else {
        candidate.source = "extension";
        rememberClips([candidate]);
      }
      loadClip(state, candidate, now, false);
      const duration = candidate[provider]?.duration ?? 43200;
      state.playback.position = typeof input.position === "number" && Number.isFinite(input.position)
        ? Math.max(0, Math.min(input.position, duration)) : 0;
      state.playback.playing = input.playing === true;
      break;
    }
    case "add-file":
    case "prime-add":
    case "netflix-add":
    case "disney-add":
    case "add": {
      if (!clip || (youtubeClip(clip) && containsVideo(clip.id))) return false;
      if (clip.twitch && containsTwitch(clip)) return false;
      if (clip.file && [state.current, ...state.playlist, ...state.history].some((entry) => entry?.key === clip.key)) return false;
      const addedStream = clipStream(clip);
      const activate = Boolean(provider && input.activate === true && canControl);
      if (addedStream) {
        const existing = state.playlist.find((entry) => entry[addedStream.provider] && entry.id === clip.id);
        if (existing) {
          const service = addedStream.provider;
          const upgraded = service === "netflix" && addedStream.url.includes("/watch/") && existing.netflix?.url.includes("/title/")
            || service === "disney" && addedStream.url.includes("/play/") && existing.disney?.url.includes("/browse/");
          const media = { ...existing[service], url: addedStream.url };
          const selected = upgraded ? { ...existing, [service]: media } : existing;
          if (upgraded) updateClip(state, existing.key, { [service]: media });
          if (activate && state.current?.key !== existing.key) {
            state.queue = state.queue.filter((entry) => entry.key !== existing.key);
            loadClip(state, selected, now, false);
          } else if (!upgraded) return false;
          break;
        }
      }
      clip.source = provider ? "extension" : "salon";
      rememberClips([clip]);
      const available = !state.current || state.current.file && state.current.file.expiresAt <= now;
      if (activate || (available && (canControl || clip.file) && filterPlaylist([clip], state.playlistSettings).length)) {
        loadClip(state, clip, now, false);
      } else {
        if (state.queue.length >= 50) throw new RequestError(409, "La file contient déjà 50 vidéos.");
        state.queue.push(clip);
      }
      break;
    }
    case "replay-file": {
      const old = state.history.find((entry) => entry.key === input.key);
      if (!old || (!old.direct && (!old.file || old.file.expiresAt <= now))) throw new RequestError(410, "Ce fichier partagé a expiré.");
      const replay = { ...old, key: crypto.randomUUID().replace(/-/g, ""), votes: [] };
      rememberClips([replay]);
      if (!state.current || (state.current.file && state.current.file.expiresAt <= now)) loadClip(state, replay, now, false);
      else {
        if (state.queue.length >= 50) throw new RequestError(409, "La file contient déjà 50 vidéos.");
        state.queue.push(replay);
      }
      break;
    }
    case "playlist": {
      if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 50
        || !input.ids.every((id) => typeof id === "string" && videoId.test(id))) {
        throw new RequestError(400, "La playlist n’a pas pu être lue.");
      }
      const unique = [...new Set(input.ids as string[])].filter((id) => !containsVideo(id));
      if (!unique.length) return false;
      const free = Math.min(50 - state.queue.length + Number(!state.current && canControl), playlistLimit - state.playlist.length);
      if (!free) throw new RequestError(409, "La file contient déjà 50 vidéos.");
      const clips = unique.slice(0, free).map((id) => newClip(id, name));
      rememberClips(clips);
      if (!state.current && canControl) {
        const first = filterPlaylist(orderedPlaylist(clips, state.playlistSettings.sort), state.playlistSettings)[0];
        if (first) {
          clips.splice(clips.indexOf(first), 1);
          loadClip(state, first, now, false);
        }
      }
      if (state.queue.length + clips.length > 50) throw new RequestError(409, "La file contient déjà 50 vidéos.");
      state.queue.push(...clips);
      break;
    }
    case "playlist-titles": {
      if (!titles?.size) return false;
      let updated = false;
      for (const entry of state.playlist) {
        const metadata = titles.get(entry.id);
        if (!metadata || !needsYoutubeMetadata(entry)) continue;
        const patch: Partial<Clip> = {};
        if (metadata.title && needsYoutubeTitle(entry)) patch.title = metadata.title;
        if (metadata.channel && !entry.channel) patch.channel = metadata.channel;
        if (patch.title || patch.channel) {
          updateClip(state, entry.key, patch);
          updated = true;
        }
      }
      return updated;
    }
    case "video-info": {
      if (!state.current || !youtubeClip(state.current) || state.current.key !== input.key) return false;
      const title = label(input.title, 160);
      let changed = false;
      if (title && needsYoutubeTitle(state.current)) {
        updateClip(state, state.current.key, { title });
        changed = true;
      }
      const rates = availableRates(input.rates);
      if (input.ratesReady === true && rates.join() !== state.rates.join()
        && (host || state.rates.length === 1 && rates.length > 1)) {
        state.rates = rates;
        const rate = rates.includes(state.preferredRate) ? state.preferredRate : 1;
        if (rate !== state.playback.rate) {
          state.playback = { ...state.playback, position: positionAt(state.playback, now), changed: now, rate };
        }
        changed = true;
      }
      return changed;
    }
    case "prime-info":
    case "disney-info":
    case "netflix-info": {
      const current = state.current;
      if (!current || !provider || stream?.provider !== provider || current.key !== input.key ||
        input.started !== undefined && input.started !== state.streamSession?.started) return false;
      const duration = typeof input.duration === "number" && Number.isFinite(input.duration) && input.duration >= 0.001 && input.duration <= 43200
        ? Math.round(input.duration * 1000) / 1000 : stream.duration;
      const title = current.title === streamingFallbackTitle(provider, current.id) ? label(input.title, 160) || current.title : current.title;
      if (duration === stream.duration && title === current.title) return false;
      updateClip(state, current.key, { [provider]: { ...current[provider], duration }, title });
      return true;
    }
    case "twitch-info": {
      const current = state.current;
      if (!current || !twitchVod || current.key !== input.key || typeof input.duration !== "number"
        || !Number.isFinite(input.duration) || input.duration <= 0 || input.duration > twitchVideoLimit) return false;
      const duration = Math.round(input.duration * 1000) / 1000;
      if (duration === twitchVod.duration) return false;
      updateClip(state, current.key, { twitch: { ...twitchVod, duration } });
      return true;
    }
    case "rate": {
      if (!state.current || state.current.key !== input.key || typeof input.rate !== "number" || !state.rates.includes(input.rate)) return false;
      if (typeof input.base === "number" && state.playback.changed !== input.base) return false;
      if (state.playback.rate === input.rate && state.preferredRate === input.rate) return false;
      state.preferredRate = input.rate;
      state.playback = { ...state.playback, position: positionAt(state.playback, now), changed: now, rate: input.rate };
      break;
    }
    case "prime-playback":
    case "disney-playback":
    case "netflix-playback":
    case "playback":
      if (!state.current || state.current.key !== input.key) return false;
      if (provider && (stream?.provider !== provider
        || (typeof input.playing !== "boolean" && (typeof input.position !== "number" || !Number.isFinite(input.position))))) return false;
      if (typeof input.base === "number" && state.playback.changed !== input.base) return false;
      if (twitchLive && (typeof input.playing !== "boolean" || input.playing === state.playback.playing)) return false;
      state.playback = {
        rate: state.playback.rate,
        changed: now,
        position: twitchLive ? 0 : typeof input.position === "number" && Number.isFinite(input.position)
          ? Math.min(positionLimit, Math.max(0, input.position))
          : positionAt(state.playback, now),
        playing: typeof input.playing === "boolean" ? input.playing : state.playback.playing,
      };
      break;
    case "end":
    case "next": {
      if (state.current?.key !== input.key) return false;
      const ending = input.action === "end";
      if (ending && (!state.current || !state.playback.playing || state.playback.changed !== input.changed)) return false;
      const next = playlistView(state).next;
      if (!next) {
        if (!ending) return false;
        const duration = twitchLive ? 0 : typeof input.duration === "number" && Number.isFinite(input.duration)
          ? Math.min(twitchVod ? positionLimit : 43200, Math.max(0, input.duration)) : positionAt(state.playback, now);
        state.playback = { ...state.playback, changed: now, position: duration, playing: false };
        return true;
      }
      const queuedIndex = state.queue.findIndex((entry) => entry.key === next.key);
      if (queuedIndex >= 0) state.queue.splice(queuedIndex, 1);
      loadClip(state, next, now, true);
      break;
    }
    case "take":
      if (playlistIndex < 0 || state.current?.key === input.key) return false;
      if (!filterPlaylist([state.playlist[playlistIndex]], state.playlistSettings).length) {
        throw new RequestError(409, "Cette vidéo ne fait plus partie de la sélection.");
      }
      if (index >= 0) state.queue.splice(index, 1);
      loadClip(state, state.playlist[playlistIndex], now, true);
      break;
    case "playlist-remove":
    case "remove": {
      if (playlistIndex < 0) return false;
      const next = state.current?.key === key ? playlistView(state).next : undefined;
      state.playlist.splice(playlistIndex, 1);
      if (index >= 0) state.queue.splice(index, 1);
      if (state.current?.key === key) {
        state.queue = state.queue.filter((entry) => entry.key !== next?.key);
        loadClip(state, next ?? null, now, state.playback.playing);
      }
      break;
    }
    case "move":
    case "reorder": {
      if (input.action === "reorder" && input.direction !== -1 && input.direction !== 1) throw new RequestError(400, "Déplacement invalide.");
      const { visible } = playlistView(state);
      const from = visible.findIndex(entry => entry.key === key);
      const to = input.action === "move" ? 0 : from + Number(input.direction);
      if (from < 0 || from === to || to < 0 || to >= visible.length) return false;
      // Freeze the displayed order into the matching slots, leaving hidden entries in place.
      visible.splice(to, 0, visible.splice(from, 1)[0]);
      const keys = new Set(visible.map(entry => entry.key));
      let i = 0;
      state.playlist = state.playlist.map(entry => keys.has(entry.key) ? visible[i++] : entry);
      delete state.unplayedCursor;
      state.playlistSettings = { ...state.playlistSettings, sort: "manual" };
      const queued = new Set(state.queue.map(entry => entry.key));
      state.queue = state.playlist.filter(entry => queued.has(entry.key));
      break;
    }
    case "vote": {
      if (playlistIndex < 0) return false;
      const clip = state.playlist[playlistIndex];
      const votes = clip.votes;
      if (votes.includes(token)) clip.votes = votes.filter((vote) => vote !== token);
      else if (votes.length < 50) votes.push(token);
      break;
    }
    case "control":
      if (!host) throw new RequestError(403, "Seul l’hôte peut changer ce réglage.");
      state.control = input.control === "host" ? "host" : "all";
      break;
    case "message": {
      const body = label(input.body, 400);
      if (!body) return false;
      const mark = input.mark === true && state.current && !twitchLive
        ? { key: state.current.key, position: positionAt(state.playback, now) }
        : undefined;
      state.messages = [...state.messages, { id: crypto.randomUUID(), author: name, body, at: now, mark }].slice(-60);
      break;
    }
    case "reaction": {
      if (typeof input.emoji !== "string" || !reactions.includes(input.emoji)) return false;
      state.reactions = [...state.reactions.filter((reaction) => reaction.at > now - 10000), {
        id: crypto.randomUUID(), author: name, emoji: input.emoji, at: now,
      }].slice(-15);
      break;
    }
    default:
      throw new RequestError(400, "Action inconnue.");
  }
  return true;
}

export async function updateRoom(code: string, token: string, input: Record<string, unknown>, file?: Clip | Clip[]) {
  const db = getDb();
  const room = await roomRow(code);
  if (input.action === "join") {
    const name = label(input.name, 28);
    if (!name) throw new RequestError(400, "Choisis un pseudo pour entrer.");
    const seenAt = Date.now();
    await db.batch([
      db.insert(members).values({ code, token, name, seenAt }).onConflictDoUpdate({
        target: [members.code, members.token], set: { name, seenAt },
      }),
      db.update(rooms).set({ activeAt: sql`max(coalesce(${rooms.activeAt}, 0), ${seenAt})` }).where(eq(rooms.code, code)),
    ]);
    return getRoom(code, token);
  }
  const own = await db.select({ name: members.name, seenAt: members.seenAt }).from(members)
    .where(and(eq(members.code, code), eq(members.token, token))).get();
  const provider = streamingAction(input.action);
  if (!own || (provider || input.action === "twitch-add") && own.seenAt <= 0) throw new RequestError(403, "Rejoins le salon pour continuer.");
  if (input.action === "leave" || input.action === "presence") {
    const now = Date.now();
    const update = db.update(members)
      .set(input.action === "leave" ? { seenAt: 0, cursorAt: null, cursorShared: false } : { seenAt: now })
      .where(and(eq(members.code, code), eq(members.token, token)));
    if (input.action === "leave") await update;
    else await db.batch([
      update,
      db.update(rooms).set({ activeAt: sql`max(coalesce(${rooms.activeAt}, 0), ${now})` }).where(eq(rooms.code, code)),
    ]);
    return getRoom(code, token);
  }
  if (input.action === "listing") {
    if (room.host !== token) throw new RequestError(403, "Seul l’hôte peut modifier la visibilité du salon.");
    if (typeof input.listed !== "boolean") throw new RequestError(400, "Visibilité invalide.");
    const now = Date.now();
    await db.update(rooms).set({ listed: input.listed, version: sql`${rooms.version} + 1`, activeAt: now }).where(eq(rooms.code, code));
    return getRoom(code, token);
  }
  const episode = provider && input.action === `${provider}-episode` && !(provider === "prime" && input.manual === true);
  const clip = input.action === "add" || input.action === "playlist-add" || input.action === "twitch-add" || episode || provider && input.action === `${provider}-add`
    ? await clipFor(input.url, own.name, input.action, input.title, input.channel)
    : input.action === "add-file" && file && !Array.isArray(file) ? { ...file, by: own.name } : undefined;
  if (input.action === "add-file" && !clip) throw new RequestError(400, "Aucun fichier transmis.");
  const direct = input.action === "add-direct" && Array.isArray(file)
    ? file.map((entry) => ({ ...entry, by: own.name })) : undefined;
  let titles: Map<string, YoutubeMetadata> | undefined;
  if (input.action === "playlist-titles") {
    const requested = input.ids;
    if (!Array.isArray(requested) || !requested.length || requested.length > youtubeTitleBatch) {
      throw new RequestError(400, "Titres demandés invalides.");
    }
    const candidates = new Set(parseState(room.state).playlist.filter(needsYoutubeMetadata).map((entry) => entry.id));
    const ids = [...new Set(requested.filter((id): id is string => typeof id === "string" && candidates.has(id)))];
    titles = new Map(await Promise.all(ids.map(async (id) => [id, await getYoutubeMetadata(id)] as const)));
  }
  for (let attempt = 0; attempt < 6; attempt++) {
    const latest = attempt === 0 ? room : await roomRow(code);
    const state = parseState(latest.state);
    if (!apply(state, input, token, own.name, latest.host === token, clip, direct, titles)) return snapshot(latest, token, state);
    rememberPlayback(state);
    const version = latest.version + 1;
    const now = Date.now();
    const write = await db.update(rooms).set({
      version, state: JSON.stringify(state), updatedAt: now,
      ...(!["video-info", "prime-info", "netflix-info", "disney-info", "twitch-info", "playlist-titles"].includes(String(input.action))
        ? { activeAt: sql`max(coalesce(${rooms.activeAt}, 0), ${now})` } : {}),
    })
      .where(and(eq(rooms.code, code), eq(rooms.version, latest.version))).returning({ version: rooms.version }).get();
    if (write) return snapshot({ ...latest, version }, token, state);
  }
  throw new RequestError(409, "Plusieurs actions ont eu lieu en même temps. Réessaie.");
}
