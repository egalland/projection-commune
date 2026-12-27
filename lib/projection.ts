import type { PlaylistSettings } from "./playlist";
import type { DirectAudio } from "./direct-media";

export const clipSources = {
  extension: "Extension",
  salon: "Ajout dans le salon",
  "youtube-playlist": "Playlist YouTube",
} as const;
export type ClipSource = keyof typeof clipSources;
export const streamingLabels = { prime: "Prime Video", netflix: "Netflix", disney: "Disney+" } as const;
export type StreamingProvider = keyof typeof streamingLabels;
type StreamingVideo = { url: string; duration?: number; manual?: boolean };
type TwitchVideo = { kind: "live"; url: string } | { kind: "video"; url: string; duration?: number };

export type Clip = {
  key: string; id: string; title: string; start: number; by: string; votes: string[];
  source?: ClipSource;
  channel?: string;
  addedOrder?: number;
  played?: boolean;
  file?: { expiresAt: number };
  prime?: StreamingVideo;
  netflix?: StreamingVideo;
  disney?: StreamingVideo;
  twitch?: TwitchVideo;
  direct?: { owner: string; duration: number; audio: boolean; audioTracks?: DirectAudio[];
    subtitles?: string[]; bitmapSubtitles?: number[]; quality?: 1080; hdrToSdr?: boolean };
};
export type Playback = { position: number; playing: boolean; changed: number; rate: number };
export type Conversation = { id: string; author: string; body: string; at: number; mark?: { key: string; position: number } };
export type Reaction = { id: string; emoji: string; author: string; at: number };
export type Salon = {
  title: string;
  current: Clip | null;
  playback: Playback;
  streamSession?: { previousKey?: string; started: number };
  queue: Clip[];
  playlist: Clip[];
  playlistSettings: PlaylistSettings;
  unplayedCursor?: string;
  history: Clip[];
  watchedYoutubeIds: string[];
  messages: Conversation[];
  reactions: Reaction[];
  control: "all" | "host";
  preferredRate: number;
  rates: number[];
};
export type Snapshot = {
  code: string;
  version: number;
  now: number;
  host: boolean;
  canControl: boolean;
  people: { name: string; host: boolean; me: boolean }[];
  voted: string[];
  playlistKeys: string[];
  nextPlaylistKey: string | null;
  listed: boolean;
  state: Salon;
};

export const videoId = /^[A-Za-z0-9_-]{11}$/;
export const youtubeTitleBatch = 8;
export const playlistLimit = 150;

export function nextPlaylistClip(playlist: Clip[], currentKey?: string): Clip | undefined {
  const index = playlist.findIndex((clip) => clip.key === currentKey);
  return playlist[index + 1];
}

export function youtubeFallbackTitle(id: string) {
  return `Vidéo YouTube · ${id}`;
}

export function needsYoutubeTitle(clip: Clip) {
  return !clip.file && !clip.direct && !clipStream(clip) && !clip.twitch && videoId.test(clip.id) &&
    (!clip.title?.trim() || clip.title === youtubeFallbackTitle(clip.id));
}
export function needsYoutubeMetadata(clip: Clip) {
  return needsYoutubeTitle(clip) || (!clip.channel && !clip.file && !clip.direct && !clipStream(clip) && !clip.twitch && videoId.test(clip.id));
}

export const fileRates = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
export const twitchVideoLimit = 48 * 3600;

function youtubeURL(input: string) {
  try {
    const clean = input.trim();
    const url = new URL(/^https?:\/\//i.test(clean) ? clean : `https://${clean}`);
    const host = url.hostname.toLowerCase();
    if (["youtu.be", "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"].includes(host)) return url;
  } catch {
    // Invalid URL.
  }
  return null;
}

export function playlistLink(input: string) {
  const id = youtubeURL(input)?.searchParams.get("list");
  return id && /^(?:PL|UU|OLAK5uy_|FL|LL)[A-Za-z0-9_-]{8,90}$/.test(id) ? id : null;
}

export function availableRates(values: unknown) {
  if (!Array.isArray(values)) return [1];
  return [...new Set([1, ...values.filter((value): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= 0.1 && value <= 2,
  )])].sort((a, b) => a - b).slice(0, 20);
}

export function playbackRateLabel(value: number) {
  return `${value.toLocaleString("fr-FR", { maximumFractionDigits: 3 })}×`;
}

export const reactions = ["❤️", "😂", "🔥", "👏", "😮"];

export function clipStream(clip?: Clip | null): (StreamingVideo & { provider: StreamingProvider; label: string }) | null {
  if (clip?.prime) return { ...clip.prime, provider: "prime", label: streamingLabels.prime };
  if (clip?.netflix) return { ...clip.netflix, provider: "netflix", label: streamingLabels.netflix };
  if (clip?.disney) return { ...clip.disney, provider: "disney", label: streamingLabels.disney };
  return null;
}

export function streamingFallbackTitle(provider: StreamingProvider, id: string) {
  return `${streamingLabels[provider]} · ${id}`;
}

export function primeVideoLink(input: string): { id: string; url: string; title?: string } | null {
  const clean = input.trim();
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(clean) ? clean : `https://${clean}`);
    if (url.protocol !== "https:" || url.port || url.username || url.password
      || !["primevideo.com", "www.primevideo.com"].includes(url.hostname)) return null;
    let segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (segments[0] === "-" && /^[a-z]{2}(?:[-_][a-z]{2})?$/i.test(segments[1] ?? "")) segments = segments.slice(2);
    if (segments[0] === "region" && /^(?:na|eu|fe)$/.test(segments[1] ?? "")) segments = segments.slice(2);
    if (segments.slice(0, 3).join("/") === "gp/video/detail") segments = segments.slice(3);
    else if (segments[0] === "detail") segments = segments.slice(1);
    else return null;
    const isId = (value: string | undefined) => /^[a-z0-9]{10}$|^[a-z0-9]{20,40}$/i.test(value ?? "");
    const slug = isId(segments[1]) ? segments[0] : undefined;
    const rawId = slug ? segments[1] : segments[0];
    if (!isId(rawId)) return null;
    const id = rawId.toUpperCase();
    const autoplay = url.searchParams.get("autoplay") === "1" ? "?autoplay=1" : "";
    return { id, url: `https://www.primevideo.com/detail/${id}${autoplay}`, ...(slug ? { title: slug.replace(/[-_]+/g, " ") } : {}) };
  } catch {
    return null;
  }
}

export function netflixLink(input: string): { id: string; url: string } | null {
  const clean = input.trim();
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(clean) ? clean : `https://${clean}`);
    if (url.protocol !== "https:" || url.port || url.username || url.password
      || !["netflix.com", "www.netflix.com"].includes(url.hostname)) return null;
    const parts = /^\/(?:[a-z]{2}(?:[-_][a-z]{2})?\/)?(watch|title)\/([0-9]{6,12})\/?$/i.exec(url.pathname);
    if (!parts) return null;
    const [, route, id] = parts;
    return { id, url: `https://www.netflix.com/${route.toLowerCase()}/${id}` };
  } catch {
    return null;
  }
}

export function disneyLink(input: string): { id: string; url: string } | null {
  const clean = input.trim();
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(clean) ? clean : `https://${clean}`);
    if (url.protocol !== "https:" || url.port || url.username || url.password
      || !["disneyplus.com", "www.disneyplus.com"].includes(url.hostname)) return null;
    const parts = /^\/(?:[a-z]{2}(?:[-_][a-z]{2})?\/)?(play\/|video\/|browse\/entity-)([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/?$/i.exec(url.pathname);
    if (!parts) return null;
    const id = parts[2].toLowerCase();
    const route = parts[1].toLowerCase() === "browse/entity-" ? "browse/entity-" : "play/";
    return { id, url: `https://www.disneyplus.com/${route}${id}` };
  } catch {
    return null;
  }
}

const twitchSiteRoutes = new Set([
  "activate", "bits", "clip", "clips", "collections", "communities", "creatorcamp", "dashboard", "directory",
  "downloads", "drops", "following", "friends", "inventory", "jobs", "login", "moderator", "p", "popout",
  "prime", "products", "search", "settings", "signup", "store", "subscriptions", "turbo", "videos", "wallet",
]);

function linkStart(value: string) {
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  const start = /^\d+$/.test(value) ? Number(value) : Number(match?.[1] || 0) * 3600 + Number(match?.[2] || 0) * 60 + Number(match?.[3] || 0);
  return Math.min(start, twitchVideoLimit);
}

export function twitchLink(input: string): { id: string; start: number; twitch: TwitchVideo } | null {
  const clean = input.trim();
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(clean) ? clean : `https://${clean}`);
    if (url.protocol !== "https:" || url.port || url.username || url.password
      || !["twitch.tv", "www.twitch.tv", "m.twitch.tv"].includes(url.hostname)) return null;
    const video = /^\/videos\/([1-9]\d{0,19})\/?$/i.exec(url.pathname);
    if (video) {
      const id = video[1];
      const start = linkStart(url.searchParams.get("t") || url.searchParams.get("time") || "");
      return { id, start, twitch: { kind: "video", url: `https://www.twitch.tv/videos/${id}${start ? `?t=${start}s` : ""}` } };
    }
    const channel = /^\/([a-z0-9_]{2,25})\/?$/i.exec(url.pathname)?.[1]?.toLowerCase();
    if (!channel || twitchSiteRoutes.has(channel)) return null;
    return { id: channel, start: 0, twitch: { kind: "live", url: `https://www.twitch.tv/${channel}` } };
  } catch {
    return null;
  }
}

export function videoLink(input: string): { id: string; start: number } | null {
  const clean = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(clean)) return { id: clean, start: 0 };
  try {
    const url = new URL(/^https?:\/\//i.test(clean) ? clean : `https://${clean}`);
    const host = url.hostname.toLowerCase();
    const parts = url.pathname.split("/").filter(Boolean);
    let id: string | null | undefined;
    if (host === "youtu.be") id = parts[0];
    else if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"].includes(host)) {
      if (parts[0] === "watch") id = url.searchParams.get("v");
      if (["shorts", "live", "embed"].includes(parts[0])) id = parts[1];
    }
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
    const value = url.searchParams.get("t") || url.searchParams.get("start") || new URLSearchParams(url.hash.slice(1)).get("t") || "";
    return { id, start: linkStart(value) };
  } catch {
    return null;
  }
}

export function positionAt(playback: Playback, now: number) {
  return playback.position + (playback.playing ? Math.max(0, now - playback.changed) / 1000 * (playback.rate || 1) : 0);
}

export function timecode(seconds: number) {
  const total = Math.max(0, Math.floor(seconds || 0));
  const remainder = String(total % 60).padStart(2, "0");
  if (total < 3600) return `${Math.floor(total / 60)}:${remainder}`;
  return `${Math.floor(total / 3600)}:${String(Math.floor(total / 60) % 60).padStart(2, "0")}:${remainder}`;
}
