import type { Clip, ClipSource } from "./projection";

export const playlistSorts = {
  manual: "Ordre manuel",
  "title-asc": "Titre · A à Z",
  "title-desc": "Titre · Z à A",
  "channel-asc": "Chaîne · A à Z",
  "channel-desc": "Chaîne · Z à A",
  newest: "Ajouts récents",
  oldest: "Ajouts anciens",
  votes: "Plus de votes",
  by: "Ajouté par · A à Z",
} as const;

export const platforms = {
  youtube: "YouTube", twitch: "Twitch", prime: "Prime Video",
  netflix: "Netflix", disney: "Disney+", file: "Fichier partagé", direct: "VLC direct",
} as const;
export type PlaylistSettings = {
  sort: keyof typeof playlistSorts;
  query: string;
  channel: string;
  by: string;
  source: "" | ClipSource;
  platform: "" | keyof typeof platforms;
  status: "" | "played" | "unplayed";
};
export const defaultSettings: PlaylistSettings = {
  sort: "manual", query: "", channel: "", by: "", source: "", platform: "", status: "",
};

export function sameSettings(a: PlaylistSettings, b: PlaylistSettings) {
  return (Object.keys(defaultSettings) as (keyof PlaylistSettings)[]).every(key => a[key] === b[key]);
}

export function clipPlatform(clip: Clip): keyof typeof platforms {
  if (clip.twitch) return "twitch";
  if (clip.prime) return "prime";
  if (clip.netflix) return "netflix";
  if (clip.disney) return "disney";
  if (clip.file) return "file";
  if (clip.direct) return "direct";
  return "youtube";
}

const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
export const compareNames = collator.compare;
function normalize(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/œ/g, "oe");
}

export function filterPlaylist(clips: Clip[], settings: PlaylistSettings) {
  const { query, channel, by, platform, source, status } = settings;
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  return clips.filter(clip => {
    if (channel && channel !== clip.channel || by && by !== clip.by) return false;
    if (platform && platform !== clipPlatform(clip) || source && source !== (clip.source ?? "salon")) return false;
    if (status && Boolean(clip.played) !== (status === "played")) return false;
    if (!terms.length) return true;
    const haystack = normalize([clip.title, clip.channel, clip.by].join(" "));
    return terms.every(term => haystack.includes(term));
  });
}

// Keep manual order for ties. Never mutate the saved list when sorting or filtering.
export function orderedPlaylist(clips: Clip[], sort: PlaylistSettings["sort"]) {
  if (sort === "manual") return clips;
  return [...clips].sort((a, b) => {
    switch (sort) {
      case "title-asc": return compareNames(a.title, b.title);
      case "title-desc": return compareNames(b.title, a.title);
      case "channel-asc":
      case "channel-desc": {
        if (!a.channel || !b.channel) return Number(!!b.channel) - Number(!!a.channel);
        const direction = sort === "channel-asc" ? 1 : -1;
        return direction * compareNames(a.channel, b.channel) || compareNames(a.title, b.title);
      }
      case "newest": return (b.addedOrder ?? 0) - (a.addedOrder ?? 0);
      case "oldest": return (a.addedOrder ?? 0) - (b.addedOrder ?? 0);
      case "by": return compareNames(a.by, b.by);
      case "votes": return b.votes.length - a.votes.length;
    }
  });
}
