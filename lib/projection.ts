export type Clip = { key: string; id: string; title: string; start: number; by: string; votes: string[] };
export type Playback = { position: number; playing: boolean; changed: number };
export type Conversation = { id: string; author: string; body: string; at: number; mark?: { key: string; position: number } };
export type Reaction = { id: string; emoji: string; author: string; at: number };
export type Salon = {
  title: string;
  current: Clip | null;
  playback: Playback;
  queue: Clip[];
  history: Clip[];
  messages: Conversation[];
  reactions: Reaction[];
  control: "all" | "host";
};
export type Snapshot = {
  code: string;
  version: number;
  now: number;
  host: boolean;
  canControl: boolean;
  people: { name: string; host: boolean; me: boolean }[];
  voted: string[];
  state: Salon;
};

export const reactions = ["❤️", "😂", "🔥", "👏", "😮"];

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
    const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
    const start = /^\d+$/.test(value) ? Number(value) : Number(match?.[1] || 0) * 3600 + Number(match?.[2] || 0) * 60 + Number(match?.[3] || 0);
    return { id, start: Math.min(start, 43200) };
  } catch {
    return null;
  }
}

export function positionAt(playback: Playback, now: number) {
  return playback.position + (playback.playing ? Math.max(0, now - playback.changed) / 1000 : 0);
}

export function timecode(seconds: number) {
  const total = Math.max(0, Math.floor(seconds || 0));
  const remainder = String(total % 60).padStart(2, "0");
  if (total < 3600) return `${Math.floor(total / 60)}:${remainder}`;
  return `${Math.floor(total / 3600)}:${String(Math.floor(total / 60) % 60).padStart(2, "0")}:${remainder}`;
}
