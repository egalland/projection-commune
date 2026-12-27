"use client";

import {
  ArrowUp, ArrowDown, AudioLines, Check, ChevronRight, Clapperboard, Clock3, Copy, Crown, ExternalLink, Film, Gamepad2,
  Headphones, Link2, ListMusic, LockKeyhole, LogIn, LogOut, MessageCircle, Pause, PenLine, Play, Plus, Puzzle,
  Eye, EyeOff, Maximize, Minimize, RotateCw, Send, Settings2, SkipForward, SlidersHorizontal, ThumbsUp, Trash2, Upload, Users, Volume2, VolumeX, X, TvMinimalPlay,
} from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { clipSources, clipStream, disneyLink, needsYoutubeMetadata, netflixLink, nextPlaylistClip, playbackRateLabel, playlistLimit, playlistLink, positionAt, primeVideoLink, reactions, timecode, twitchLink, twitchVideoLimit, videoLink,
  youtubeFallbackTitle, youtubeTitleBatch, type Clip, type Snapshot } from "@/lib/projection";
import { Player, PlaylistPreview, type PlayerHandle, type PlayerReading, type YoutubeSound } from "./player";
import { PlaylistFilters, PlaylistTools } from "./playlist-controls";
import { defaultSettings, type PlaylistSettings } from "@/lib/playlist";
import { PlaybackTimeline } from "./playback-timeline";
import { FilePlayer } from "./file-player";
import { TwitchPlayer } from "./twitch-player";
import { mediaRequest, uploadFilm } from "./file-upload";
import { companionPost, companionRequest } from "./direct-connection";
import { directPath, type DirectFile } from "@/lib/direct-media";
import { filmType, maxFilmSize } from "@/lib/film-format";
import { RoomEffectButton, RoomSignalSettings, RoomSurface, RoomVideoEffectTarget, RoomYoutubePointerSurface } from "./room-surface";
import { RoomBoard, type BoardQuickImage, type BoardQuickVideo } from "./room-board";
import { RoomDrawingGame, useRoomDrawingGame } from "./room-drawing-game";
import { CinemaPanel, useCinema, useCinemaDock } from "./cinema";
import type { ActiveRoom } from "@/lib/room-signals";
import type { YoutubeChapter } from "@/lib/youtube-chapters";

const example = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
const savedNameKey = "projection-name";
const codePattern = /^[a-f0-9]{12}$/;
type SettingsSection = "room" | "history" | "reactions";
type DialogName = "create" | "join" | "invite" | "playlist" | "filters" | "rooms" | "settings" | "vlc";
const vlcKeyStorage = "projection-vlc-key";

function getToken() {
  const existing = sessionStorage.getItem("projection-session");
  if (existing && /^[a-f0-9]{32}$/.test(existing)) return existing;
  const token = crypto.randomUUID().replace(/-/g, "");
  sessionStorage.setItem("projection-session", token);
  return token;
}

class RoomError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request(code: string, input?: Record<string, unknown>, keepalive = false) {
  const start = Date.now();
  const response = await fetch(`/api/rooms${code ? `/${code}` : ""}`, {
    method: input ? "POST" : "GET",
    headers: { "X-Projection-Session": getToken(), ...(input ? { "Content-Type": "application/json" } : {}) },
    cache: "no-store",
    signal: AbortSignal.timeout(9000),
    keepalive,
    body: input ? JSON.stringify(input) : undefined,
  });
  const result: unknown = await response.json().catch(() => ({}));
  const detail = result && typeof result === "object" && "error" in result && typeof result.error === "string" ? result.error : "";
  if (!response.ok) throw new RoomError(response.status, detail || "La connexion au salon a échoué.");
  const snapshot = result as Snapshot;
  const end = Date.now();
  return { snapshot, offset: snapshot.now - (start + end) / 2, roundTrip: end - start };
}

function Thumb({ clip, playable = false }: { clip: Clip; playable?: boolean }) {
  const youtube = !clip.file && !clip.direct && !clip.twitch && !clipStream(clip);
  return <span className="thumb" aria-hidden="true">
    {!playable && (youtube ? <Play size={18}/> : <Film size={18}/>)}
    {youtube && <img alt="" src={`https://i.ytimg.com/vi/${clip.id}/mqdefault.jpg`} loading="lazy"
      onError={(event) => { event.currentTarget.hidden = true; }}/>}
    {playable && <span className="thumb-play"><Play size={12} fill="currentColor"/></span>}
  </span>;
}

function clipLabel(clip: Clip) {
  return clip.title?.trim() || clipStream(clip)?.label || (clip.twitch ? "Twitch" : clip.file || clip.direct ? "Fichier vidéo" : youtubeFallbackTitle(clip.id));
}

function ClipTitle({ clip, current = false, upcoming = false }: { clip: Clip; current?: boolean; upcoming?: boolean }) {
  const title = clipLabel(clip);
  const stream = clipStream(clip);
  const source = clip.source ?? (clip.file || clip.direct || clip.twitch || stream ? "salon" : undefined);
  return <span className="clip-copy"><b title={title}>{title}</b>
    {clip.channel && <span className="clip-channel" title={clip.channel}>{clip.channel}</span>}
    <span className="clip-meta">
    {upcoming && <span className="upcoming-label">À suivre</span>}
    {stream && <span className="clip-source" data-clip-source={stream.provider}>{stream.label}</span>}
    {clip.twitch && <span className="clip-source" data-clip-source="twitch">{clip.twitch.kind === "live" ? "Twitch · Direct" : "Twitch · Rediffusion"}</span>}
    {source && <span className="clip-source" data-clip-source={source}>{clipSources[source]}</span>}
    <small>{current ? "En cours de lecture" : clip.by}</small>
  </span></span>;
}

export default function Page() {
  const [room, setRoom] = useState<Snapshot | null>(null);
  const live = useRef<Snapshot | null>(null);
  const activeCode = useRef("");
  const offset = useRef(0);
  const timing = useRef({ latency: Infinity, at: 0 });
  const [online, setOnline] = useState(true);
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const cinema = useCinema({ dialogOpen: Boolean(dialog) });
  const [cinemaChat, setCinemaChat] = useState(true);
  const [playlistExpanded, setPlaylistExpanded] = useState(false);
  const [cinemaQueue, setCinemaQueue] = useState(true);
  const [boardRoom, setBoardRoom] = useState<string | null>(null);
  const [boardAnchor, setBoardAnchor] = useState<HTMLButtonElement | null>(null);
  const [quickVideo, setQuickVideo] = useState<BoardQuickVideo | null>(null);
  const [quickImage, setQuickImage] = useState<BoardQuickImage | null>(null);
  const [cinemaAdd, setCinemaAdd] = useState(false);
  const [cinemaControls, setCinemaControls] = useState(true);
  const { dock, awake: dockAwake } = useCinemaDock(cinema.surface, cinema.active, cinema.active && !cinemaControls);
  const [cinemaCaptions, setCinemaCaptions] = useState<HTMLDivElement | null>(null);
  const [pendingCode, setPendingCode] = useState("");
  const [name, setName] = useState("");
  const [roomTitle, setRoomTitle] = useState("");
  const [url, setUrl] = useState("");
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("room");
  const [chat, setChat] = useState("");
  const [guessFeedback, setGuessFeedback] = useState<{ code: string; roundId: string; result: "correct" | "close" | "wrong" } | null>(null);
  const [mark, setMark] = useState(false);
  const [notice, setNotice] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [filmProgress, setFilmProgress] = useState<{ name: string; percent: number } | null>(null);
  const [fileVolume, setFileVolume] = useState(1);
  const [youtubeSound, setYoutubeSound] = useState<YoutubeSound | null>(null);
  const [twitchSound, setTwitchSound] = useState<YoutubeSound | null>(null);
  const [twitchFits, setTwitchFits] = useState(false);
  const [twitchRetry, setTwitchRetry] = useState(0);
  const [twitchRateClip, setTwitchRateClip] = useState<string>();
  const [twitchFullscreen, setTwitchFullscreen] = useState(false);
  const sound = youtubeSound ?? { level: 100, muted: false };
  const youtubeMuted = sound.muted || sound.level === 0;
  function changeYoutubeSound(next: YoutubeSound) {
    setYoutubeSound(next);
    player.current?.setSound?.(next);
  }
  const [vlcHostClip, setVlcHostClip] = useState<string | null>(null);
  const [browserSound, setBrowserSound] = useState(false);
  const [vlcCode, setVlcCode] = useState("");
  const [pictureMode, setPictureMode] = useState("auto");
  const [vlcKey, setVlcKey] = useState<string | null>(null);
  const [vlcRetry, setVlcRetry] = useState(0);
  const [directAudioChoice, setDirectAudioChoice] = useState<{ clip: string; track: number } | null>(null);
  const [directSubtitleChoice, setDirectSubtitleChoice] = useState<{ clip: string; track: number } | null>(null);
  const [sending, setSending] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [playerError, setPlayerError] = useState("");
  const [youtubeRetry, setYoutubeRetry] = useState(0);
  const [chapterMetadata, setChapterMetadata] = useState<{ id: string; chapters: YoutubeChapter[] } | null>(null);
  const titleLookup = useRef({ code: "", attempts: new Map<string, number>(), inFlight: false });
  const [reading, setReading] = useState<PlayerReading | null>(null);
  const [clock, setClock] = useState(0);
  const pendingSeek = useRef<{ code: string; key: string; position: number } | null>(null);
  const displayedClock = useRef<{ code: string; key?: string; changed: number; position: number } | null>(null);
  const [savingSelection, setSavingSelection] = useState(false);
  const [playlist, setPlaylist] = useState("");
  const [playlistURL, setPlaylistURL] = useState("");
  const [playlistIds, setPlaylistIds] = useState<string[] | null>(null);
  const [directory, setDirectory] = useState<ActiveRoom[] | null>(null);
  const [listNewRoom, setListNewRoom] = useState(true);
  const queuedPlayback = useRef(Promise.resolve(true));
  const [copied, setCopied] = useState(false);
  const player = useRef<PlayerHandle>(null);
  const stageSlot = useRef<HTMLDivElement>(null);
  const playerCard = useRef<HTMLElement>(null);
  const drawing = useRoomDrawingGame({ code: room?.code, getToken, onError: setNotice });
  const fileInput = useRef<HTMLInputElement>(null);
  const filmUpload = useRef<{ code: string; controller: AbortController } | null>(null);

  const modal = useRef<HTMLDialogElement>(null);
  const chatList = useRef<HTMLDivElement>(null);
  const playlistList = useRef<HTMLOListElement>(null);
  const activePlaylistRow = useRef<HTMLLIElement>(null);
  const chatFollows = useRef(true);
  const sessionAction = useRef(false);
  const ended = useRef("");
  const joinNotice = useRef(false);

  const state = room?.state;
  const current = state?.current;
  const stream = clipStream(current);
  const twitch = current?.twitch;
  const twitchLive = twitch?.kind === "live";
  const twitchVod = twitch?.kind === "video";
  const isTwitch = Boolean(twitch);
  const twitchRateReady = twitchVod && Boolean(current && twitchRateClip === current.key);
  const directHost = Boolean(current?.direct && vlcHostClip === current.key);
  const audioTracks = current?.direct?.audioTracks ?? [];
  const subtitleTracks = current?.direct?.subtitles ?? [];
  const audioTrack = directAudioChoice && directAudioChoice.clip === current?.key
    ? directAudioChoice.track : (audioTracks.find((track) => track.default) ?? audioTracks[0])?.id;
  const subtitleTrack = directSubtitleChoice && directSubtitleChoice.clip === current?.key ? directSubtitleChoice.track : undefined;
  const embeddedControls = current && !current.file && !current.direct && !stream && !twitch;
  const youtubeId = embeddedControls ? current.id : undefined;
  const chapters = chapterMetadata?.id === youtubeId ? chapterMetadata?.chapters : undefined;
  const bitmapCaptions = subtitleTrack !== undefined && current?.direct?.bitmapSubtitles?.includes(subtitleTrack);
  const duration = twitchLive ? 0 : stream ? stream.duration ?? 0
    : (twitchVod ? twitch.duration : undefined) ?? reading?.duration ?? current?.direct?.duration ?? 0;
  const queue = state?.queue ?? [];
  const allClips = state?.playlist ?? (current ? [current, ...queue] : queue);
  const settings = state?.playlistSettings ?? defaultSettings;
  const visibleKeys = room?.playlistKeys && new Set(room.playlistKeys);
  const playlistEntries = visibleKeys ? allClips.filter(clip => visibleKeys.has(clip.key)) : allClips;
  const upcoming = room?.nextPlaylistKey === undefined ? nextPlaylistClip(playlistEntries, current?.key)
    : playlistEntries.find(clip => clip.key === room.nextPlaylistKey);
  const history = state?.history ?? [];
  const messages = state?.messages ?? [];
  const canControl = room?.canControl ?? false;
  const playing = state?.playback.playing ?? false;
  const playlistFree = Math.min(50 - queue.length + Number(!current && canControl), playlistLimit - allClips.length);
  const shareUrl = room && typeof window !== "undefined" ? `${location.origin}/?salon=${room.code}` : "";

  const leaveRoomCinema = useEffectEvent(() => { void cinema.toggle(); });
  const revealDrawingChat = useEffectEvent(() => {
    setCinemaControls(true);
    setPlaylistExpanded(false);
    setCinemaChat(true);
  });
  useEffect(() => {
    if (drawing.active) revealDrawingChat();
  }, [cinema.active, drawing.active]);

  useEffect(() => {
    if (!youtubeId) return;
    const controller = new AbortController();
    void fetch(`/api/youtube/${encodeURIComponent(youtubeId)}/chapters`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const { chapters } = await response.json() as { chapters: YoutubeChapter[] };
        if (!controller.signal.aborted && Array.isArray(chapters)) setChapterMetadata({ id: youtubeId, chapters });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [youtubeId]);

  useEffect(() => {
    if (isTwitch && cinema.active) leaveRoomCinema();
  }, [cinema.active, isTwitch]);

  useLayoutEffect(() => {
    const slot = stageSlot.current;
    if (!isTwitch || !slot) return;
    const measure = () => setTwitchFits(slot.clientWidth >= 400 && slot.clientHeight >= 300);
    const observer = new ResizeObserver(measure);
    observer.observe(slot);
    measure();
    return () => observer.disconnect();
  }, [isTwitch]);

  useEffect(() => {
    const update = () => setTwitchFullscreen(Boolean(playerCard.current && document.fullscreenElement === playerCard.current));
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  useEffect(() => {
    if (!twitchVod && playerCard.current && document.fullscreenElement === playerCard.current) {
      void document.exitFullscreen().catch(() => {});
    }
  }, [twitchVod]);

  useEffect(() => {
    const list = playlistList.current;
    const row = activePlaylistRow.current;
    if (!list || !row || !list.clientHeight) return;
    const viewport = list.getBoundingClientRect();
    const bounds = row.getBoundingClientRect();
    if (bounds.top < viewport.top) list.scrollTop += bounds.top - viewport.top;
    else if (bounds.bottom > viewport.bottom) list.scrollTop += Math.min(bounds.top - viewport.top, bounds.bottom - viewport.bottom);
  }, [room?.code, current?.key, cinema.active, cinemaQueue, cinemaControls, boardRoom]);

  useEffect(() => {
    if (!room?.code || !state) return;
    const code = room.code;
    if (titleLookup.current.code !== code) titleLookup.current = { code, attempts: new Map(), inFlight: false };
    const lookup = titleLookup.current;
    if (lookup.inFlight) return;
    const now = Date.now();
    const clips = state.playlist ?? (state.current ? [state.current, ...state.queue] : state.queue);
    const ids = [...new Set(clips.filter(needsYoutubeMetadata).map((clip) => clip.id))]
      .filter((id) => now - (lookup.attempts.get(id) ?? -Infinity) >= 90000)
      .slice(0, youtubeTitleBatch);
    if (!ids.length) return;
    lookup.inFlight = true;
    ids.forEach((id) => lookup.attempts.set(id, now));
    void request(code, { action: "playlist-titles", ids }).then(accept).catch(() => {}).finally(() => { lookup.inFlight = false; });
  }, [room?.code, state]);

  function roomClock(snapshot: Snapshot) {
    const seek = pendingSeek.current;
    if (seek && seek.code === snapshot.code && seek.key === snapshot.state.current?.key) {
      return seek.position;
    }
    return positionAt(snapshot.state.playback, Date.now() + offset.current);
  }

  function accept(result: Awaited<ReturnType<typeof request>>) {
    const next = result.snapshot;
    if (activeCode.current !== next.code) return;
    if (live.current && (next.version < live.current.version || (next.version === live.current.version && next.now < live.current.now))) return;
    const now = Date.now();
    if (result.roundTrip <= timing.current.latency + 15 || now - timing.current.at > 12000) {
      timing.current = { latency: result.roundTrip, at: now };
      offset.current = result.offset;
    }
    live.current = next;
    setRoom(next);
    setOnline(true);
  }

  function enter(result: Awaited<ReturnType<typeof request>>) {
    const code = result.snapshot.code;
    const previous = activeCode.current;
    activeCode.current = code;
    if (filmUpload.current && filmUpload.current.code !== code) filmUpload.current.controller.abort();
    if (previous && previous !== code) void request(previous, { action: "leave" }, true).catch(() => {});
    live.current = null;
    timing.current = { latency: Infinity, at: 0 };
    window.history.replaceState(null, "", `/?salon=${code}`);
    setPendingCode(code);
    accept(result);
    setDialog(null);
  }

  useEffect(() => {
    setName(localStorage.getItem(savedNameKey) || "");
    setVlcKey(sessionStorage.getItem(vlcKeyStorage));
    const params = new URLSearchParams(location.search);
    const code = params.get("salon") || "";
    if (!codePattern.test(code)) return;
    setPendingCode(code);
    const bestName = localStorage.getItem(savedNameKey);
    if (!bestName) {
      setDialog("join");
      return;
    }
    let active = true;
    request(code).then((result) => {
      if (active) enter(result);
    }).catch(() => {
      if (active) setDialog("join");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const element = modal.current;
    if (!element) return;
    const needsModal = dialog !== "settings";
    if (element.open && (!dialog || element.matches(":modal") !== needsModal)) element.close();
    if (dialog && !element.open) {
      if (needsModal) element.showModal();
      else element.show();
    }
  }, [dialog]);

  useEffect(() => {
    if (!room?.code) return;
    const code = room.code;
    let active = true;
    let fetching = false;
    let heartbeat = 0;
    function tick() {
      if (fetching || !active) return;
      fetching = true;
      const presence = !document.hidden && Date.now() - heartbeat > 7500;
      request(code, presence ? { action: "presence" } : undefined).then((result) => {
        if (!active) return;
        if (presence) heartbeat = Date.now();
        accept(result);
      }).catch(() => {
        if (active) setOnline(false);
      }).finally(() => { fetching = false; });
    }
    tick();
    let timer: number;
    function schedule() {
      window.clearInterval(timer);
      if (!document.hidden) tick();
      timer = window.setInterval(tick, document.hidden ? 2100 : 650);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [room?.code]);

  useEffect(() => {
    setReading(null);
    setBlocked(false);
    setPlayerError("");
    ended.current = "";
  }, [current?.key]);

  useEffect(() => {
    function tick() {
      const active = live.current;
      if (!active) return;
      const { code, state: { current, playback } } = active;
      const key = current?.key;
      const projected = roomClock(active);
      const seek = pendingSeek.current;
      if (seek?.code === code && seek.key === key) {
        setClock(projected);
        return;
      }
      const prior = displayedClock.current;
      const sameAnchor = prior?.code === code && prior.key === key && prior.changed === playback.changed;
      const position = playback.playing && sameAnchor ? Math.max(prior.position, projected) : projected;
      displayedClock.current = { code, key, changed: playback.changed, position };
      setClock(position);
    }
    tick();
    const timer = window.setInterval(tick, 300);
    return () => window.clearInterval(timer);
  }, [room?.code, current?.key, state?.playback.changed]);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(""), 3800);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    chatFollows.current = true;
  }, [room?.code]);

  useEffect(() => {
    const list = chatList.current;
    if (list && chatFollows.current) list.scrollTop = list.scrollHeight;
  }, [messages.at(-1)?.id, room?.code]);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 2300);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  useEffect(() => {
    if (dialog !== "rooms") return;
    let active = true;
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch("/api/rooms", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const data: ActiveRoom[] = await response.json();
        if (active) {
          setDirectory(data);
          setDialogError("");
        }
      } catch {
        if (active) setDialogError("La liste des salons est momentanément indisponible.");
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 8000);
    return () => { active = false; controller.abort(); window.clearInterval(timer); };
  }, [dialog]);

  function openDialog(next: DialogName) {
    setDialogError("");
    if (next === "rooms") setDirectory(null);
    if (next === "settings") setSettingsSection("room");
    if (next === "vlc") setVlcCode(vlcKey ?? "");
    if (next === "playlist") {
      setPlaylistURL(playlistLink(url) ? url : "");
      setPlaylist("");
      setPlaylistIds(null);
    }
    setDialog(next);
  }

  async function submitRoom(event: FormEvent) {
    event.preventDefault();
    if (sessionAction.current) return;
    if (dialog === "join" && !codePattern.test(pendingCode)) {
      setDialogError("Entre un code de 12 caractères ou un lien d’invitation.");
      return;
    }
    sessionAction.current = true;
    setBusy(true);
    setDialogError("");
    let entered = false;
    try {
      const result = dialog === "create"
        ? await request("", { title: roomTitle, name, listed: listNewRoom })
        : await request(pendingCode, { action: "join", name });
      localStorage.setItem(savedNameKey, name.trim());
      enter(result);
      entered = true;
      if (playlistLink(url) && joinNotice.current) openDialog("playlist");
      else if ((videoLink(url) || twitchLink(url) || primeVideoLink(url) || netflixLink(url) || disneyLink(url)) && joinNotice.current) {
        const added = await request(result.snapshot.code, { action: "add", url });
        accept(added);
        setUrl("");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Le salon est indisponible.";
      if (entered) setNotice(message);
      else setDialogError(message);
    } finally {
      joinNotice.current = false;
      setBusy(false);
      sessionAction.current = false;
    }
  }

  async function send(input: Record<string, unknown>) {
    const code = activeCode.current;
    if (!code) return false;
    try {
      accept(await request(code, input));
      return true;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "L’action a échoué.");
      return false;
    }
  }

  async function saveSelection(selection: PlaylistSettings) {
    if (!room || !canControl || savingSelection) return;
    setSavingSelection(true);
    setDialogError("");
    try {
      accept(await request(room.code, { action: "playlist-settings", settings: selection, baseSettings: settings }));
      if (activeCode.current !== room.code) return;
      if (dialog === "filters") setDialog(null);
      if (playlistList.current) playlistList.current.scrollTop = 0;
    } catch (error) {
      const message = error instanceof Error ? error.message : "La sélection n’a pas été enregistrée.";
      if (dialog === "filters") setDialogError(message);
      else setNotice(message);
    } finally {
      setSavingSelection(false);
    }
  }

  async function addVideo(event: FormEvent) {
    event.preventDefault();
    if (adding) return;
    if (playlistLink(url)) {
      if (!room) {
        joinNotice.current = true;
        openDialog("create");
      } else openDialog("playlist");
      return;
    }
    if (!videoLink(url) && !twitchLink(url) && !primeVideoLink(url) && !netflixLink(url) && !disneyLink(url)) {
      setNotice("Colle un lien YouTube, Twitch, Prime Video, Netflix ou Disney+.");
      return;
    }
    if (!room) {
      joinNotice.current = true;
      openDialog("create");
      return;
    }
    setAdding(true);
    if (await send({ action: "add", url })) {
      setUrl("");
    }
    setAdding(false);
  }

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    if (!chat.trim() || sending) return;
    setSending(true);
    try {
      if (room && drawing.canGuess) {
        const { code } = room;
        const roundId = drawing.roundId;
        const result = await drawing.guess(chat);
        if (result === "ignored" || activeCode.current !== code) return;
        if (result === "wrong" && !await send({ action: "message", body: chat })) return;
        setGuessFeedback({ code, roundId, result });
      } else if (!await send({ action: "message", body: chat, mark })) return;
      setChat("");
      setMark(false);
    } finally {
      setSending(false);
    }
  }

  function sendPlayback(input: Record<string, unknown>, code: string) {
    const sent = queuedPlayback.current.then(() =>
      activeCode.current === code ? send(input) : false,
    );
    queuedPlayback.current = sent;
    return sent;
  }

  function updatePlayback(position?: number, playing?: boolean) {
    const currentRoom = live.current;
    const clip = currentRoom?.state.current;
    if (!currentRoom?.canControl || !clip || clip.twitch?.kind === "live" && position !== undefined && playing === undefined) return;
    const seek = position === undefined ? null : { code: currentRoom.code, key: clip.key, position };
    if (seek) {
      pendingSeek.current = seek;
      setClock(seek.position);
    }
    player.current?.command({ position, playing });
    const provider = clipStream(clip)?.provider;
    const sent = sendPlayback({ action: provider ? `${provider}-playback` : "playback", key: clip.key, position, playing }, currentRoom.code);
    if (seek) void sent.then(() => {
      if (pendingSeek.current === seek) pendingSeek.current = null;
    });
  }

  function nativePlayback(input: { position?: number; playing?: boolean }, base: number, key?: string) {
    const currentRoom = live.current;
    if (!currentRoom?.canControl || !currentRoom.state.current) return;
    if (key && key !== currentRoom.state.current.key) return;
    sendPlayback({ action: "playback", key: currentRoom.state.current.key, base, ...input }, currentRoom.code);
  }

  function changeRate(rate: number, base?: number) {
    const currentRoom = live.current;
    const clip = currentRoom?.state.current;
    if (!currentRoom?.canControl || !clip || !currentRoom.state.rates.includes(rate)
      || (clip.twitch?.kind === "video" && twitchRateClip !== clip.key)) return;
    if (base === undefined && !clip.twitch) player.current?.command({ rate });
    sendPlayback({ action: "rate", key: clip.key, rate, base }, currentRoom.code);
  }

  async function importPlaylist() {
    if (!playlistIds?.length || busy) return;
    const count = Math.min(playlistIds.length, playlistFree);
    if (count <= 0) {
      setDialogError("La playlist est pleine.");
      return;
    }
    setBusy(true);
    setDialogError("");
    const ok = await send({ action: "playlist", ids: playlistIds.slice(0, count) });
    setBusy(false);
    if (ok) {
      setDialog(null);
      if (playlistLink(url)) setUrl("");
      setNotice(count === 1 ? "1 vidéo importée" : `${count} vidéos importées`);
    } else setDialogError("Impossible d’ajouter la playlist. Réessaie.");
  }

  function onEnded(key: string, length: number) {
    const currentRoom = live.current;
    const clip = currentRoom?.state.current;
    const playback = currentRoom?.state.playback;
    if (!currentRoom?.canControl || clip?.key !== key || !playback?.playing) return;
    const signature = `${clip.key}-${playback.changed}`;
    if (ended.current === signature) return;
    ended.current = signature;
    void send({ action: "end", key: clip.key, changed: playback.changed, duration: length }).then((ok) => { if (!ok) ended.current = ""; });
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
    } catch {
      const input = modal.current?.querySelector<HTMLInputElement>("#share-url");
      input?.focus();
      input?.select();
      setNotice("Sélectionne le lien pour le copier.");
    }
  }

  function leave() {
    const code = activeCode.current;
    activeCode.current = "";
    filmUpload.current?.controller.abort();
    live.current = null;
    setRoom(null);
    setPlaylistExpanded(false);
    setPendingCode("");
    setDialog(null);
    window.history.replaceState(null, "", "/");
    if (code) void request(code, { action: "leave" }, true).catch(() => {});
  }

  async function addFilm(file: File | undefined) {
    const code = activeCode.current;
    if (!file || !code || filmUpload.current) return;
    if (!filmType(file.name)) { setNotice("Choisis un fichier vidéo MP4 ou WebM."); return; }
    if (file.size < 12 || file.size > maxFilmSize) { setNotice("Le fichier doit faire au maximum 2 Gio."); return; }
    const controller = new AbortController();
    filmUpload.current = { code, controller };
    setFilmProgress({ name: file.name, percent: 0 });
    try {
      const snapshot = await uploadFilm(code, getToken(), file, controller.signal,
        (sent) => setFilmProgress({ name: file.name, percent: Math.floor(sent / file.size * 100) }));
      if (activeCode.current === code) {
        const latest = live.current;
        if (!latest || snapshot.version > latest.version || (snapshot.version === latest.version && snapshot.now >= latest.now)) {
          live.current = snapshot;
          setRoom(snapshot);
        }
        setNotice("Le fichier est disponible dans le salon pendant 24 heures.");
      }
    } catch (error) {
      if (activeCode.current === code) setNotice(controller.signal.aborted ? "Envoi annulé."
        : error instanceof Error ? error.message : "Le transfert vidéo a échoué.");
    } finally {
      filmUpload.current = null;
      setFilmProgress(null);
    }
  }

  async function shareFromVlc(event: FormEvent) {
    event.preventDefault();
    const code = activeCode.current;
    const key = vlcCode.trim().toLowerCase();
    if (!code || busy || !/^[a-f0-9]{24}$/.test(key)) return;
    setBusy(true);
    setDialogError("");
    try {
      const response = await companionRequest("/status", key, { signal: AbortSignal.timeout(10_000) });
      const helper = await response.json() as { quality?: number; pictureModes?: boolean };
      if (helper.quality !== 1080) throw new Error("Télécharge et relance le nouvel assistant VLC pour le 1080p et les pistes intégrées.");
      if (!helper.pictureModes && pictureMode !== "original") {
        throw new Error("Cet assistant ne corrige pas le HDR. Ferme-le, télécharge la nouvelle version ci-dessus et saisis son nouveau code. Pour continuer sans correction, choisis « Image d’origine ».");
      }
      sessionStorage.setItem(vlcKeyStorage, key);
      setVlcKey(key);
      const picked = await companionPost("/pick", key, { pictureMode }, AbortSignal.timeout(310_000));
      const { selected, rejected, adjusted, missingHdrFilters } = await picked.json() as {
        selected: DirectFile[]; rejected: string[]; adjusted?: boolean; missingHdrFilters?: boolean;
      };
      const missingFilters = "Pour convertir le HDR, installe FFmpeg avec les filtres zscale et tonemap sur le PC qui partage.";
      if (!selected.length) {
        if (rejected.length) setDialogError(missingHdrFilters ? missingFilters : "Aucune des vidéos sélectionnées n’a pu être ouverte.");
        return;
      }
      if (activeCode.current !== code) return;
      const start = Date.now();
      const snapshot = await mediaRequest<Snapshot>(directPath(code), getToken(), {
        body: { action: "publish", files: selected }, signal: AbortSignal.timeout(12_000),
      });
      const end = Date.now();
      accept({ snapshot, roundTrip: end - start, offset: snapshot.now - (start + end) / 2 });
      setDialog(null);
      const sharing = selected.length === 1 ? "Vidéo en partage direct." : `${selected.length} vidéos en partage direct.`;
      const hdr = selected.some(film => film.hdrToSdr);
      const filterNotice = adjusted ? " Filtre VLC appliqué."
        : pictureMode === "all" || (hdr && pictureMode !== "neutral") ? " Aucun réglage d’image actif enregistré dans VLC." : "";
      setNotice(missingHdrFilters ? "Vidéos HDR ignorées. " + missingFilters
        : rejected.length ? "Certaines vidéos n’ont pas pu être ouvertes. Les autres sont dans le salon."
        : (hdr ? "HDR converti en SDR pour le salon." : sharing) + filterNotice);
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : "Impossible de connecter VLC.");
    } finally { setBusy(false); }
  }

  function adjustClock(by: number) {
    const active = live.current;
    if (active) updatePlayback(Math.min(duration || (twitchVod ? twitchVideoLimit : 43200), Math.max(0, roomClock(active) + by)));
  }

  function togglePlayback() {
    updatePlayback(playing ? undefined : (duration && clock >= duration - 0.6 ? 0 : undefined), !playing);
  }

  function focusVideoLink() {
    if (cinema.active) {
      setCinemaAdd(true);
      requestAnimationFrame(() => document.getElementById("video-url")?.focus({ preventScroll: true }));
    } else document.getElementById("video-url")?.focus();
  }

  const showBoard = Boolean(room && boardRoom === room.code);
  const guessResult = drawing.active && guessFeedback && guessFeedback.code === room?.code && guessFeedback.roundId === drawing.roundId
    ? guessFeedback.result : null;
  const drawingToggle = room && <button type="button" className={cinema.active ? "button secondary" : "icon-btn"}
    aria-label="Trait commun" aria-pressed={drawing.active} disabled={drawing.busy}
    title={drawing.active ? "Arrêter Trait commun" : "Ouvrir Trait commun"} data-deposit-control
    onClick={() => { setGuessFeedback(null); void drawing.toggle(); }}>
    <Gamepad2 size={17} aria-hidden="true"/>{cinema.active && <span>Trait commun</span>}
  </button>;

  function toggleCinema() {
    setCinemaControls(true);
    setCinemaAdd(false);
    void cinema.toggle();
  }

  function resizeTwitchPlayer() {
    const target = twitchVod ? playerCard.current : stageSlot.current;
    if (!target?.requestFullscreen) {
      setNotice("Agrandis la fenêtre pour afficher le lecteur Twitch.");
      return;
    }
    if (document.fullscreenElement === target) {
      if (twitchVod) void document.exitFullscreen().catch(() => {});
      return;
    }
    void target.requestFullscreen().catch(() => setNotice("Agrandis la fenêtre pour afficher le lecteur Twitch."));
  }

  return (
    <RoomSurface key={room?.code || "home"} code={room?.code} modalOpen={Boolean(dialog)} getToken={getToken} onError={setNotice}
      quickVideo={quickVideo && quickVideo.code === room?.code ? quickVideo : null}
      quickImage={quickImage && quickImage.code === room?.code ? quickImage : null}
      surfaceRef={cinema.surface} cinema={cinema.active && !twitch} cinemaControls={cinemaControls}>
      <header className="topbar" data-signal-zone="header">
        <div className="nav shell">
          <a className="brand" href="/" onClick={(event) => { if (room) { event.preventDefault(); setNotice("Utilise Quitter pour revenir à l’accueil."); } }}>
            <span className="brand-glyph"><Play size={20} fill="currentColor"/></span><span>La <small>commune</small></span>
          </a>
          <div className="nav-actions">
            <button type="button" className="button secondary rooms-nav" onClick={() => openDialog("rooms")}><Users size={17}/> Salons</button>
            <button type="button" className="button secondary settings-button" aria-label="Réglages" title="Réglages"
              aria-expanded={dialog === "settings"} onClick={() => dialog === "settings" ? setDialog(null) : openDialog("settings")}><Settings2 size={18}/><span>Réglages</span></button>
            {room ? <>
              <span className="connection"><i className={online ? "online" : "offline"}/>{online ? "En ligne" : "Reconnexion…"}</span>
              <button type="button" className="button secondary quit" onClick={leave}><LogOut size={17}/><span>Quitter</span></button>
              <button type="button" className="button primary" onClick={() => openDialog("invite")}><Link2 size={17}/> Inviter</button>
            </> : <>
              <button type="button" className="button secondary join-top" onClick={() => { joinNotice.current = false; openDialog("join"); }}><LogIn size={17}/> Rejoindre</button>
              <button type="button" className="button primary" onClick={() => { joinNotice.current = false; openDialog("create"); }}><Plus size={18}/> Créer un salon</button>
            </>}
          </div>
        </div>
      </header>

      <main className="room-view">
        <section className="room-heading" data-signal-zone="heading">
          <div>
            <h1>{state?.title ?? "On lance quoi ?"}</h1>
            {room && <p className="people"><Users size={17}/> {room.people.length} {room.people.length === 1 ? "personne" : "personnes"} <span className="divider">·</span> {room.people.map((person, index) => <span className="person" key={index}>{person.host && <Crown size={13} aria-label="Hôte"/>}{person.name}{person.me ? " (toi)" : ""}</span>)}</p>}
          </div>
          <div className="heading-actions">
            {room && <RoomEffectButton/>}
            <span className="source-tag">{twitch ? <><TvMinimalPlay size={20}/> {twitchLive ? "Twitch" : "Rediffusion Twitch"}</> : stream ? <><Film size={19}/> {stream.label}</> : current?.direct ? <><Film size={19}/> VLC direct{current.direct.quality === 1080 ? " · 1080p" : ""}{current.direct.hdrToSdr && " · HDR corrigé"}</> : current?.file
              ? <><Film size={19}/> Fichier partagé</> : <><TvMinimalPlay size={20}/> YouTube</>}</span>
          </div>
        </section>

        {cinema.active && !twitch && <nav className="cinema-panel-tools" aria-label="Panneaux du plein écran">
          <button type="button" className="button secondary" aria-pressed={cinemaChat} aria-controls="cinema-chat"
            title="Afficher ou masquer la discussion" onClick={() => setCinemaChat(!cinemaChat)}><MessageCircle size={17}/> <span>Chat</span></button>
          <button type="button" className="button secondary" aria-pressed={cinemaQueue} aria-controls="cinema-queue"
            title="Afficher ou masquer la playlist" onClick={() => setCinemaQueue(!cinemaQueue)}><ListMusic size={17}/> <span>Playlist</span></button>
          {room && <button type="button" ref={setBoardAnchor} className="button secondary" aria-label="Ouvrir les outils du calque"
            title="Outils du calque" aria-expanded={showBoard} data-deposit-control
            onClick={() => setBoardRoom(showBoard ? null : room.code)}><PenLine size={17}/> <span>Calque</span></button>}
          {drawingToggle}
          <button type="button" className="button secondary" aria-expanded={cinemaAdd} aria-controls="cinema-add"
            title="Afficher les outils d’ajout de vidéos" onClick={() => setCinemaAdd(!cinemaAdd)}><Plus size={17}/> <span>Ajouter</span></button>
          <button type="button" className="button secondary" aria-label="Masquer l’interface" title="Masquer l’interface"
            onClick={() => setCinemaControls(false)}><EyeOff size={17}/></button>
        </nav>}

        <div className="layout">
          <div className="main-column">
            <section className="player-card" ref={playerCard} data-twitch-vod={twitchVod || undefined} aria-label="Lecteur du salon">
              <div className="stage-slot" ref={stageSlot} data-twitch={twitch ? (twitchFits && !playerError ? "player" : "fallback") : undefined}
                data-embedded-controls={embeddedControls || undefined}
                data-bitmap-captions={bitmapCaptions || undefined}><div className="stage" data-signal-zone={twitch ? undefined : "stage"}>
                {current && twitch ? (twitchFits && !playerError
                  ? <TwitchPlayer key={`${current.key}/${twitchRetry}`} ref={player} clip={current}
                    playback={state!.playback} offset={offset.current} canControl={canControl} sound={twitchSound} onSound={setTwitchSound}
                    onReading={setReading} onEnded={(length) => onEnded(current.key, length)} onBlocked={setBlocked} onError={setPlayerError}
                    onNativePlayback={(input, base) => nativePlayback(input, base, current.key)}
                    onRateSupport={(available) => setTwitchRateClip((previous) => available ? current.key : previous === current.key ? undefined : previous)}
                    onVideoDuration={(length) => send({ action: "twitch-info", key: current.key, duration: length })}/>
                  : <div className="empty-stage streaming-stage"><div className="stage-content">
                    <strong>{clipLabel(current)}</strong>
                    <span>{playerError || "Le lecteur Twitch a besoin de plus de place."}</span>
                    {playerError
                      ? <button className="button secondary" type="button" onClick={() => { setPlayerError(""); setTwitchRetry((value) => value + 1); }}>Relancer le lecteur</button>
                      : <button className="button secondary" type="button" onClick={resizeTwitchPlayer}><Maximize size={16}/> Agrandir le lecteur</button>}
                    <a className="button primary" href={twitch.url} target="_blank" rel="noopener noreferrer">Ouvrir sur Twitch <ExternalLink size={16}/></a>
                  </div></div>) : current && stream ? <div className="empty-stage streaming-stage">
                  <div className="stage-grid" aria-hidden="true"/>
                  <div className="stage-content">
                    <strong>{clipLabel(current)}</strong>
                    <a className="button primary" href={stream.manual ? "https://www.primevideo.com/" : stream.url} target="_blank" rel="noopener noreferrer">
                      {stream.manual ? "Ouvrir Prime Video" : `Ouvrir sur ${stream.label}`} <ExternalLink size={16}/>
                    </a>
                    <span>{stream.manual
                      ? "Choisissez l’épisode sur Prime Video, puis cliquez sur « Je regarde cet épisode » dans le volet LC."
                      : `Associez l’extension au salon et lancez le même titre sur ${stream.label}.`}</span>
                  </div>
                </div> : current ? <>
                  {current.file || current.direct
                    ? <FilePlayer key={`${current.key}/${vlcRetry}`} ref={player} code={room!.code} id={current.id} title={current.title}
                      playback={state!.playback} offset={offset.current} getToken={getToken} volume={fileVolume}
                      directClip={current.direct ? current : undefined} localKey={current.direct ? vlcKey : null}
                      audioTrack={audioTrack} subtitleTrack={subtitleTrack} browserSound={browserSound}
                      cinema={cinema.active} cinemaCaptions={cinemaCaptions}
                      onVlcHost={(host) => setVlcHostClip(host ? current.key : null)}
                      onReading={setReading} onEnded={(length) => onEnded(current.key, length)} onBlocked={setBlocked} onError={setPlayerError} onVlcError={setNotice}/>
                    : <Player key={youtubeRetry} ref={player} clip={current} playback={state!.playback} offset={offset.current} canControl={canControl}
                    sound={youtubeSound} onSound={setYoutubeSound}
                    onReading={setReading} onEnded={(length) => onEnded(current.key, length)} onBlocked={setBlocked} onError={setPlayerError}
                    onNativePlayback={nativePlayback} onNativeRate={changeRate}
                    onVideoInfo={(key, rates, title) => { void send({ action: "video-info", key, rates, title, ratesReady: true }); }}/>}
                  {embeddedControls && !playerError && <RoomYoutubePointerSurface onClick={canControl ? () => {
                    if (blocked && playing) player.current?.command({ playing: true });
                    else togglePlayback();
                  } : undefined}/>}
                  {blocked && playing && !playerError && <button className="button primary enable" onClick={() => {
                    if (current.file || current.direct) player.current?.activateSound?.();
                    else player.current?.command({ playing: true });
                  }}><Play size={18}/> {current.file || current.direct ? "Activer la lecture et le son" : "Activer le lecteur"}</button>}
                  {playerError && <div className="player-error" role="status"><Film size={26}/><b>Lecture indisponible</b><span>{playerError}</span>
                    {current.direct ? <button type="button" className="button secondary" onClick={() => { setPlayerError(""); setVlcRetry((value) => value + 1); }}>Reconnecter</button>
                      : !current.file && <>
                        <button type="button" className="button secondary" onClick={() => { setPlayerError(""); setYoutubeRetry((value) => value + 1); }}>Relancer le lecteur</button>
                        <a href={`https://www.youtube.com/watch?v=${current.id}`} target="_blank" rel="noreferrer">Ouvrir sur YouTube <ExternalLink size={15}/></a>
                      </>}</div>}
                </> : <div className="empty-stage">
                  <div className="stage-grid" aria-hidden="true"/>
                  <div className="rings" aria-hidden="true"><div/><div/><div/><div/></div>
                  <span className="stage-corner"><i/> {room ? "En attente" : "Prêt à projeter"}</span>
                  <div className="stage-content">
                    <div className="stage-icon" aria-hidden="true"><Play size={38} fill="currentColor"/></div>
                    <strong>{room ? "À toi de lancer la séance" : "Le même écran. Où que tu sois."}</strong>
                    <span>{room ? "Ajoute un lien vidéo ou un fichier." : "Crée un salon et invite tes amis."}</span>
                  </div>
                </div>}
                {current && !twitch && <RoomVideoEffectTarget/>}
              </div></div>

              {cinema.active && <div className="cinema-captions" ref={setCinemaCaptions}/>}
              {cinema.active && !cinemaControls && <button type="button" className="sr-only cinema-interface-shortcut"
                onClick={() => setCinemaControls(true)}>Réafficher l’interface</button>}
              <div className="playback-dock" ref={dock} data-dock-awake={dockAwake || undefined}>
              <div className="player-tools" data-signal-zone="player">
                <button className="icon-btn play-control" type="button" title={playing ? "Mettre en pause" : "Lancer la lecture"} aria-label={playing ? "Mettre en pause" : "Lancer la lecture"} disabled={!current || !canControl || Boolean(playerError)} onClick={togglePlayback}>{playing ? <Pause size={21} fill="currentColor"/> : <Play size={20} fill="currentColor"/>}</button>
                {!twitchLive && <>
                  <button className="icon-btn skip-ten skip-back" type="button" title="Reculer de 10 secondes" aria-label="Reculer de 10 secondes" disabled={!current || !canControl || Boolean(playerError)} onClick={() => adjustClock(-10)}><RotateCw size={17}/> <small>10</small></button>
                  <button className="icon-btn skip-ten" type="button" title="Avancer de 10 secondes" aria-label="Avancer de 10 secondes" disabled={!current || !canControl || Boolean(playerError)} onClick={() => adjustClock(10)}><RotateCw size={17}/> <small>10</small></button>
                </>}
                <button className="icon-btn next-control" type="button" title={upcoming ? `Vidéo suivante · ${upcoming.title}` : "Vidéo suivante"} aria-label="Vidéo suivante" disabled={!upcoming || !canControl} onClick={() => void send({ action: "next", key: current?.key })}><SkipForward size={20}/></button>
                {twitchLive ? <span className="twitch-live-label">Direct Twitch</span> :
                  <PlaybackTimeline key={current?.key ?? ""} clock={clock} duration={duration} chapters={chapters}
                    disabled={!current || !duration || !canControl || Boolean(playerError)} onSeek={updatePlayback}/>}
                {!stream && <button className="icon-btn sync-button" type="button" title={reading ? `Resynchroniser · lecteur ${reading.time.toFixed(2)} s · écart ${reading.drift.toFixed(2)} s · vitesse ${playbackRateLabel(reading.rate)}` : "Resynchroniser"} aria-label="Resynchroniser mon lecteur" disabled={!current || Boolean(playerError)} onClick={() => {
                  const active = live.current?.state.playback;
                  if (active) player.current?.command({ position: positionAt(active, Date.now() + offset.current), playing: active.playing, rate: active.rate });
                }}><RotateCw size={17}/></button>}
                {!twitch && <button className="icon-btn cinema-toggle" type="button" aria-label={cinema.active ? "Quitter le plein écran" : "Plein écran du salon"}
                  title={cinema.active ? "Quitter le plein écran" : "Plein écran avec les commandes du salon"}
                  aria-pressed={cinema.active} onClick={toggleCinema}>{cinema.active ? <Minimize size={20}/> : <Maximize size={20}/>}</button>}
                {twitchVod && <button className="icon-btn cinema-toggle" type="button"
                  aria-label={twitchFullscreen ? "Quitter le plein écran" : "Plein écran de la rediffusion"}
                  title={twitchFullscreen ? "Quitter le plein écran" : "Plein écran avec les commandes de lecture"}
                  aria-pressed={twitchFullscreen} onClick={resizeTwitchPlayer}>{twitchFullscreen ? <Minimize size={20}/> : <Maximize size={20}/>}</button>}
                {twitch && <a className="icon-btn" href={twitch.url} target="_blank" rel="noopener noreferrer" aria-label="Ouvrir sur Twitch" title="Ouvrir sur Twitch"><ExternalLink size={18}/></a>}
                {twitch && blocked && playing && !playerError && <span className="twitch-blocked" role="status">Clique sur Lecture dans Twitch.</span>}
                {cinema.active && !cinemaControls && <button type="button" className="icon-btn" data-deposit-control
                  aria-label="Réafficher l’interface" title="Réafficher l’interface" onClick={() => setCinemaControls(true)}><Eye size={18}/></button>}
              </div>
              {current && !stream && !twitchLive && <div className="player-details" data-signal-zone="details">
                <label className="rate-control"><span>Vitesse du salon</span>
                  <select aria-label="Vitesse du salon" value={state?.playback.rate || 1} disabled={!canControl || Boolean(playerError) || !state?.rates || state.rates.length < 2 || (twitchVod && !twitchRateReady)}
                    onChange={(event) => changeRate(Number(event.target.value))}>
                    {(state?.rates ?? [1]).map((rate) => <option key={rate} value={rate}>{playbackRateLabel(rate)}</option>)}
                  </select>
                </label>
                {twitchVod && !twitchRateReady && <a className="twitch-speed-help" href="/extension-projection-commune.zip" download>Extension requise pour régler la vitesse Twitch</a>}
                {embeddedControls && <div className="file-volume youtube-volume" data-deposit-control>
                  <button type="button" className="icon-btn volume-toggle" disabled={Boolean(playerError)}
                    title={youtubeMuted ? "Activer mon son YouTube" : "Couper mon son YouTube"}
                    aria-label={youtubeMuted ? "Activer mon son YouTube" : "Couper mon son YouTube"}
                    onClick={() => changeYoutubeSound({ level: sound.level || 100, muted: !youtubeMuted })}>
                    {youtubeMuted ? <VolumeX size={16}/> : <Volume2 size={16}/>}
                  </button>
                  <input aria-label="Volume YouTube" aria-valuetext={`${youtubeMuted ? 0 : sound.level} %`}
                    type="range" min="0" max="100" step="1" value={youtubeMuted ? 0 : sound.level}
                    disabled={Boolean(playerError)} onChange={(event) => {
                      const level = Number(event.currentTarget.value);
                      changeYoutubeSound(level ? { level, muted: false } : { ...sound, muted: true });
                    }}/>
                </div>}
                {(current.file || current.direct) && <div className="file-volume">
                  {directHost ? <button type="button" className="button secondary output-choice" aria-pressed={browserSound}
                    title={browserSound ? "Passer le son dans VLC" : "Écouter le son dans le navigateur"}
                    onClick={() => {
                      if (!browserSound) {
                        if (!fileVolume) setFileVolume(1);
                        player.current?.activateSound?.();
                      }
                      setBrowserSound(!browserSound);
                    }}><Volume2 size={16}/> <span>Son&nbsp;: {browserSound ? "navigateur" : "VLC"}</span></button>
                    : <button type="button" className="icon-btn volume-toggle" title={fileVolume ? "Couper mon son" : "Activer mon son"}
                      aria-label={fileVolume ? "Couper mon son" : "Activer mon son"} onClick={() => {
                        if (!fileVolume) player.current?.activateSound?.();
                        setFileVolume(fileVolume ? 0 : 1);
                      }}>{fileVolume ? <Volume2 size={16}/> : <VolumeX size={16}/>}</button>}
                  {(!directHost || browserSound) && <input aria-label="Volume de mon lecteur" type="range" min="0" max="1" step=".05" value={fileVolume}
                    onChange={(event) => setFileVolume(Number(event.currentTarget.value))}/>}
                </div>}
                {audioTracks.length > 0 && <label className="media-track-choice">
                  <span>Audio</span>
                  <select aria-label="Piste audio de mon lecteur" value={audioTrack ?? ""}
                    onChange={(event) => {
                      setPlayerError("");
                      setDirectAudioChoice({ clip: current.key, track: Number(event.currentTarget.value) });
                    }}>
                    {audioTracks.map((track) => <option key={track.id} value={track.id}>{track.label}</option>)}
                  </select>
                </label>}
                {subtitleTracks.length > 0 && <label className="media-track-choice">
                  <span>Sous-titres</span>
                  <select aria-label="Sous-titres de mon lecteur" value={subtitleTrack ?? -1}
                    onChange={(event) => {
                      setPlayerError("");
                      setDirectSubtitleChoice({ clip: current.key, track: Number(event.currentTarget.value) });
                    }}>
                    <option value={-1}>Désactivés</option>
                    {subtitleTracks.map((label, index) => <option key={index} value={index}>{label}</option>)}
                  </select>
                </label>}
                {!twitch && <RoomEffectButton video/>}
                {reading && <span className="sync-status" data-player-time={reading.time.toFixed(3)} data-player-rate={reading.rate} data-player-mode={reading.mode} data-player-offset={reading.drift.toFixed(3)}
                  title={`Temps réel du lecteur ${reading.time.toFixed(2)} s. Écart ${reading.drift.toFixed(2)} s.`}>
                  {!online ? "Reconnexion…" : reading.mode === 3 ? "Chargement…" : blocked && playing ? "Lecteur à activer"
                    : twitchVod && state?.playback.rate !== reading.rate ? `Lecteur à ${playbackRateLabel(reading.rate)}`
                    : Math.abs(reading.drift) < 0.8 ? "Synchronisé" : "Synchronisation…"}
                </span>}
              </div>}
              </div>
            </section>

            <form id="cinema-add" data-signal-zone="video" className="add-video" onSubmit={addVideo} data-cinema-add-open={cinemaAdd || undefined}>
              <label className="sr-only" htmlFor="video-url">Lien vidéo</label>
              <div className="add-row">
                <input id="video-url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="YouTube, Twitch, Prime Video, Netflix ou Disney+" maxLength={1024} required/>
                <button type="submit" className="button primary" aria-label={adding ? "Ajout…" : "Ajouter"} disabled={adding}><Plus size={18}/> <span>{adding ? "Ajout…" : "Ajouter"}</span></button>
                {room && <button type="button" className="button secondary link-action"
                  title="Envoyer un fichier vidéo MP4 ou WebM" aria-label="Envoyer un fichier vidéo"
                  disabled={Boolean(filmProgress)} onClick={() => fileInput.current?.click()}><Upload size={17}/> <span>Fichier</span></button>}
                {room && <button type="button" className="button secondary link-action vlc-action" title="Partager depuis VLC, sans envoi du fichier"
                  aria-label="VLC direct" onClick={() => openDialog("vlc")}><Film size={17}/> <span>VLC<span className="vlc-label-long"> direct</span></span></button>}
                {room ? <button type="button" className="button secondary link-action" title="Importer une playlist" aria-label="Importer une playlist" onClick={() => openDialog("playlist")}><ListMusic size={17}/> <span>Playlist</span></button>
                  : <button type="button" className="button secondary link-action" title="Essayer une vidéo d’exemple" aria-label="Essayer une vidéo d’exemple" onClick={() => { setUrl(example); document.getElementById("video-url")?.focus(); }}><ChevronRight size={17}/> <span>Exemple</span></button>}
              </div>
              {room && <input ref={fileInput} type="file" accept=".mp4,.m4v,.webm,video/mp4,video/webm" hidden
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  void addFilm(file);
                }}/>}
              {filmProgress && <div className="film-upload">
                <span title={filmProgress.name}>{filmProgress.percent === 100 ? "Finalisation…" : `Envoi · ${filmProgress.percent} %`}</span>
                <progress aria-label="Progression de l’envoi vidéo" value={filmProgress.percent} max={100}/>
                <button type="button" className="icon-btn" title="Annuler l’envoi" aria-label="Annuler l’envoi vidéo"
                  disabled={filmProgress.percent === 100} onClick={() => filmUpload.current?.controller.abort()}><X size={16}/></button>
              </div>}
            </form>
          </div>

          <aside className="side" aria-label="Playlist, calque et discussion"
            data-playlist-expanded={room && !cinema.active && playlistExpanded || undefined}>
            <CinemaPanel name="queue" title="Playlist" icon={<ListMusic size={19}/>} active={cinema.active}
              open={cinemaQueue} onClose={() => setCinemaQueue(false)} actions={<>
                <span className="rail-count">{playlistEntries.length}{playlistEntries.length !== allClips.length && " / " + allClips.length}</span>
                {room && !cinema.active && !drawing.active && <button type="button" className="icon-btn playlist-resize"
                  aria-expanded={playlistExpanded} aria-controls="cinema-queue" onClick={() => setPlaylistExpanded(!playlistExpanded)}
                  title={playlistExpanded ? "Réduire la playlist" : "Agrandir la playlist"}
                  aria-label={playlistExpanded ? "Réduire la playlist" : "Agrandir la playlist"}>
                  {playlistExpanded ? <Minimize size={16}/> : <Maximize size={16}/>}
                </button>}
                {room && !cinema.active && <button type="button" ref={setBoardAnchor} className="icon-btn open-room-board"
                  title="Outils du calque" aria-label="Ouvrir les outils du calque" aria-expanded={showBoard} data-deposit-control
                  onClick={() => setBoardRoom(showBoard ? null : room.code)}><PenLine size={17}/></button>}
                {!cinema.active && drawingToggle}
                <a className="icon-btn" href="/extension-projection-commune.zip" download
                  title="Télécharger l’extension La commune" aria-label="Télécharger l’extension La commune"><Puzzle size={17}/></a>
                <button type="button" className="icon-btn" title="Ajouter une vidéo" aria-label="Ajouter une vidéo"
                  onClick={focusVideoLink}><Plus size={19}/></button>
              </>}>
              <div className="panel-content">
                {room && <PlaylistTools settings={settings} canControl={canControl} saving={savingSelection}
                  save={saveSelection} open={() => openDialog("filters")} first={playlistEntries[0]}
                  playFirst={clip => {
                    if (clip.key === current?.key) updatePlayback(clip.start, true);
                    else void send({ action: "take", key: clip.key });
                  }}/>}
                {current && visibleKeys && !visibleKeys.has(current.key) && <span className="playlist-outside"
                  title={clipLabel(current)}>Hors sélection · {clipLabel(current)}</span>}
                {playlistEntries.length ? <ol className="clip-list" ref={playlistList}>{playlistEntries.map((clip, index) => {
                  const active = clip.key === current?.key;
                  const playable = canControl && !active;
                  const entry = <><Thumb clip={clip} playable={playable}/><ClipTitle clip={clip} current={active} upcoming={clip.key === upcoming?.key}/></>;
                  return <li className={active ? "queue-clip playlist-item queue-current" : "queue-clip playlist-item"}
                    ref={active ? activePlaylistRow : undefined} data-upcoming={clip.key === upcoming?.key || undefined} aria-current={active || undefined} key={clip.key}>
                    {canControl ? <button type="button" className="clip-launch"
                      aria-label={playable ? `Lire « ${clipLabel(clip)} »` : undefined}
                      aria-disabled={active || undefined} tabIndex={active ? -1 : undefined}
                      onClick={() => { if (playable) void send({ action: "take", key: clip.key }); }}>{entry}</button>
                      : <div className="clip-launch">{entry}</div>}
                    <div className="clip-actions">
                      <button className="icon-btn" aria-pressed={room?.voted.includes(clip.key)} title="Voter pour cette vidéo" onClick={() => void send({ action: "vote", key: clip.key })}><ThumbsUp size={15}/><span>{clip.votes.length}</span></button>
                      {canControl && <>
                        <button className="icon-btn" title="Monter la vidéo" aria-label="Monter la vidéo" disabled={index === 0}
                          onClick={() => void send({ action: "reorder", key: clip.key, direction: -1 })}><ArrowUp size={15}/></button>
                        <button className="icon-btn" title="Descendre la vidéo" aria-label="Descendre la vidéo" disabled={index === playlistEntries.length - 1}
                          onClick={() => void send({ action: "reorder", key: clip.key, direction: 1 })}><ArrowDown size={15}/></button>
                        <button className="icon-btn" title="Retirer de la playlist" aria-label="Retirer de la playlist"
                          onClick={() => void send({ action: "remove", key: clip.key })}><Trash2 size={15}/></button>
                      </>}
                    </div>
                  </li>;
                })}</ol> : allClips.length ? <div className="panel-empty playlist-no-match">
                  <b>Aucune vidéo ne correspond aux filtres.</b>
                </div> : <div className="panel-empty"><div className="empty-icon"><ListMusic size={25}/></div><b>Aucune vidéo dans la playlist</b></div>}
              </div>
            </CinemaPanel>
            <CinemaPanel name="chat" title="Discussion" icon={<MessageCircle size={18}/>} active={cinema.active}
              open={cinemaChat} onClose={() => setCinemaChat(false)}
              actions={room && <span className="rail-status">{room.people.length} en ligne</span>}>
              <div className="panel-content">
                {messages.length ? <div ref={chatList} className="message-list" role="log" aria-label="Messages du salon"
                  onScroll={(event) => {
                    const list = event.currentTarget;
                    chatFollows.current = list.scrollHeight - list.clientHeight - list.scrollTop < 36;
                  }}>
                  {messages.map((entry) => <div className="message" key={entry.id}>
                    <span className="avatar">{entry.author.slice(0, 1).toUpperCase()}</span>
                    <div><b>{entry.author}</b><p>{entry.body}</p>
                      {entry.mark && <button type="button" className="timestamp" disabled={!canControl || current?.key !== entry.mark.key}
                        onClick={() => updatePlayback(entry.mark?.position)}><Clock3 size={13}/> {timecode(entry.mark.position)}</button>}
                    </div>
                  </div>)}
                </div> : <div className="panel-empty"><div className="empty-icon"><MessageCircle size={25}/></div><b>Aucun message pour le moment</b></div>}
                {room ? <form className="message-form" onSubmit={sendMessage}>
                  {guessResult && <p className="drawing-guess-feedback" data-result={guessResult} role="status">
                    {guessResult === "correct" ? "Mot trouvé !" : guessResult === "close" ? "Tu chauffes !" : "Essaie encore."}
                  </p>}
                  <div>
                    <input aria-label={drawing.canGuess ? "Proposer un mot" : "Message"} value={chat} onChange={(event) => {
                      setChat(event.target.value);
                      setGuessFeedback(null);
                    }} placeholder={drawing.canGuess ? "Propose un mot…" : "Écris un message…"} maxLength={400} required/>
                    {current && !twitchLive && !drawing.canGuess && <button type="button" className="icon-btn mark-button" aria-pressed={mark} title="Joindre la position de la vidéo" aria-label="Joindre la position de la vidéo" onClick={() => setMark(!mark)}><Clock3 size={17}/></button>}
                    <button type="submit" className="button primary" disabled={sending || !chat.trim()} title="Envoyer" aria-label="Envoyer"><Send size={17}/></button>
                  </div>
                </form> : <button className="button secondary panel-call" onClick={() => openDialog("create")}><Plus size={18}/> Créer un salon</button>}
              </div>
            </CinemaPanel>
          </aside>
        </div>
      </main>

      {room && <RoomBoard key={room.code} code={room.code} getToken={getToken}
        anchor={boardAnchor} open={showBoard && (!cinema.active || cinemaControls) && !dialog}
        onQuickVideoChange={setQuickVideo}
        onQuickImageChange={setQuickImage}
        onOpen={() => setBoardRoom(room.code)}
        onClose={() => setBoardRoom(null)}/>}
      {room && <RoomDrawingGame game={drawing} stageRef={stageSlot}/>}
      {notice && <div className="toast" role="status">{notice}<button className="icon-btn" aria-label="Fermer" onClick={() => setNotice("")}><X size={17}/></button></div>}

      <dialog ref={modal} aria-labelledby="dialog-heading"
        className={dialog === "filters" ? "dialog filter-dialog" : dialog === "playlist" ? "dialog playlist-dialog" : dialog === "settings" ? "dialog settings-dialog" : "dialog"}
        onCancel={(event) => { if (busy || savingSelection) event.preventDefault(); else { setDialog(null); joinNotice.current = false; } }}
        onKeyDown={(event) => { if (dialog === "settings" && event.key === "Escape" && !event.defaultPrevented) setDialog(null); }}
        onClick={(event) => { if (event.target === event.currentTarget && !busy && !savingSelection && dialog !== "settings") { setDialog(null); joinNotice.current = false; } }}>
        {dialog && <div className="dialog-inner">
          <button type="button" className="icon-btn close-dialog" aria-label="Fermer" disabled={busy || savingSelection} onClick={() => { setDialog(null); joinNotice.current = false; }}><X size={20}/></button>
          <div className="empty-icon">{dialog === "filters" ? <SlidersHorizontal size={22}/> : dialog === "invite" ? <Link2 size={24}/> : dialog === "join" ? <LogIn size={24}/> : dialog === "playlist" ? <ListMusic size={24}/> : dialog === "rooms" ? <Users size={24}/> : dialog === "settings" ? <Settings2 size={24}/> : <Clapperboard size={24}/>}</div>
          <h2 id="dialog-heading">{dialog === "filters" ? "Tri et filtres" : dialog === "invite" ? "Inviter au salon" : dialog === "join" ? "Rejoindre un salon" : dialog === "playlist" ? "Importer une playlist" : dialog === "rooms" ? "Salons actifs" : dialog === "settings" ? "Réglages" : dialog === "vlc" ? "VLC direct" : "Créer un salon"}</h2>
          {dialog === "filters" ? <PlaylistFilters clips={allClips} settings={settings} canControl={canControl}
            saving={savingSelection} save={saveSelection} error={dialogError}/> : dialog === "invite" ? <>
            <p>Partage ce lien avec les personnes qui ont accès au site.</p>
            <label htmlFor="share-url">Lien d’invitation</label>
            <div className="add-row"><input id="share-url" readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()}/><button type="button" className="button primary" onClick={copyInvite}>{copied ? <Check size={18}/> : <Copy size={18}/>} {copied ? "Copié" : "Copier"}</button></div>
            <p className="invite-code">Code du salon <b>{room?.code}</b></p>
          </> : dialog === "rooms" ? <>
            {!directory && !dialogError && <p role="status">Chargement des salons…</p>}
            {dialogError && <p role="alert" className="dialog-error">{dialogError}</p>}
            {directory?.length === 0 && <p>Aucun salon actif dans la liste.</p>}
            {directory && directory.length > 0 && <ul className="directory-list">
              {directory.map((entry) => <li key={entry.code}>
                <div><b>{entry.title}</b><small>{entry.viewers === 0 ? "Personne en ligne" : `${entry.viewers} en ligne`}</small></div>
                <button className="button secondary" type="button" disabled={entry.code === room?.code}
                  aria-label={`Rejoindre ${entry.title}`} onClick={() => { setPendingCode(entry.code); openDialog("join"); }}>
                  {entry.code === room?.code ? "Ton salon" : "Rejoindre"}</button>
              </li>)}
            </ul>}
            <button className="button secondary directory-invite" type="button" onClick={() => { setPendingCode(""); openDialog("join"); }}><Link2 size={16}/> Rejoindre par invitation</button>
          </> : dialog === "playlist" ? <>
            <form onSubmit={(event) => {
              event.preventDefault();
              const id = playlistLink(playlistURL);
              setDialogError(id ? "" : "Colle un lien vers une playlist YouTube.");
              if (id && id !== playlist) { setPlaylistIds(null); setPlaylist(id); }
            }}>
              <label>Lien de la playlist<div className="add-row"><input required value={playlistURL}
                onChange={(event) => { setPlaylistURL(event.target.value); setPlaylist(""); setPlaylistIds(null); setDialogError(""); }}
                placeholder="Colle le lien de la playlist" maxLength={1024}/><button type="submit" className="button secondary">Charger</button></div></label>
            </form>
            {playlist && <PlaylistPreview key={playlist} id={playlist} onLoad={setPlaylistIds} onError={setDialogError}/>}
            {playlist && !playlistIds && !dialogError && <p role="status">Lecture de la playlist…</p>}
            {playlistIds && <p role="status">{playlistIds.length} {playlistIds.length === 1 ? "vidéo trouvée" : "vidéos trouvées"}. {Math.min(playlistIds.length, playlistFree)} peuvent être ajoutées.</p>}
            {dialogError && <p role="alert" className="dialog-error">{dialogError}</p>}
            <button type="button" className="button primary" disabled={!playlistIds?.length || busy} onClick={() => void importPlaylist()}>{busy ? "Import…" : "Ajouter à la file"}</button>
          </> : dialog === "vlc" ? <>
            <p>Le film reste sur ton PC. L’assistant convertit le HDR en SDR pour tous les spectateurs et peut reprendre les réglages d’image enregistrés dans VLC.</p>
            <a className="button secondary vlc-download" href="/assistant-vlc-windows.zip?v=hdr1" download>Télécharger l’assistant VLC pour Windows</a>
            <p>Décompresse l’archive, lance l’assistant et colle son code.</p>
            <form onSubmit={shareFromVlc}>
              <label>Code de l’assistant<input type="password" autoComplete="off" placeholder="24 caractères" value={vlcCode}
                onChange={(event) => setVlcCode(event.target.value)} required pattern="[A-Fa-f0-9]{24}" maxLength={24}/></label>
              <label>Image partagée
                <select className="vlc-picture" value={pictureMode} onChange={(event) => setPictureMode(event.target.value)} disabled={busy}>
                  <option value="auto">Auto · filtre VLC sur le HDR</option>
                  <option value="all">Filtre VLC sur HDR et SDR</option>
                  <option value="neutral">HDR sans filtre VLC</option>
                  <option value="pq">Forcer HDR10 + filtre VLC</option>
                  <option value="original">Image d’origine</option>
                </select>
              </label>
              {dialogError && <p role="alert" className="dialog-error">{dialogError}</p>}
              <button type="submit" className="button primary" disabled={busy}>{busy ? "Attente de la sélection…" : "Choisir les vidéos"}</button>
            </form>
          </> : dialog === "settings" ? <>
            <div className="tabs settings-tabs" aria-label="Sections des réglages">
              <button type="button" aria-pressed={settingsSection === "room"} onClick={() => setSettingsSection("room")}>Salon</button>
              <button type="button" aria-pressed={settingsSection === "history"} onClick={() => setSettingsSection("history")}>Historique</button>
              {room && <button type="button" aria-pressed={settingsSection === "reactions"} onClick={() => setSettingsSection("reactions")}>Réactions</button>}
            </div>
              {settingsSection === "room" && <div className="settings-section settings-panel">
                <div className="settings-card" data-signal-zone="settings">
                  <div className="settings-icon">{room ? <LockKeyhole size={21}/> : <Headphones size={22}/>}</div>
                  <div>
                    <b>{room ? "Commandes du salon" : "Une séance à plusieurs"}</b>
                    {(current?.file || current?.direct || stream || twitch) && <p>Tous les participants pilotent cette lecture.</p>}
                    {room?.host ? <label className="setting-select"><span className="sr-only">Qui peut contrôler la lecture</span><select value={state?.control} onChange={(event) => void send({ action: "control", control: event.target.value })}><option value="all">Tout le monde peut piloter</option><option value="host">L’hôte pilote la lecture</option></select></label>
                      : !current?.file && !current?.direct && !stream && !twitch && <p>{room ? (state?.control === "host" ? "L’hôte pilote la lecture." : "Tout le monde peut piloter.") : "Invite tes amis avec le lien du salon."}</p>}
                    {room?.host && <label className="listing-choice"><input type="checkbox" checked={room.listed}
                      onChange={(event) => void send({ action: "listing", listed: event.target.checked })}/> Visible dans la liste des salons</label>}
                  </div>
                </div>
                {room && <RoomSignalSettings/>}
                <div className="settings-card extension-settings">
                  <div className="settings-icon"><Puzzle size={21}/></div>
                  <div>
                    <b>Extension La commune</b>
                    <p>Sur Windows, ouvre Activer.cmd une fois pour mettre à jour l’extension en un clic et conserver tes réglages.</p>
                    <div className="extension-downloads">
                      <a href="/assistant-la-commune-windows.zip" download>Assistant Windows</a>
                      <a href="/extension-projection-commune.zip" download>Extension ZIP</a>
                    </div>
                  </div>
                </div>
                {room && <div className="panel-participants people" aria-label="Participants">
                  <Users size={17} aria-hidden="true"/>
                  {room.people.map((person, index) => <span className="person" key={index}>{person.host && <Crown size={13} aria-label="Hôte"/>}{person.name}{person.me ? " (toi)" : ""}</span>)}
                </div>}
              </div>}
              {settingsSection === "history" && <div className="settings-section">
                <div className="panel-heading"><h2>Historique</h2><span>{history.length}</span></div>
                {history.length ? <ol className="clip-list">{history.map((clip) => <li className="queue-clip" key={clip.key}>
                  <Thumb clip={clip}/><div className="clip-copy"><b>{clip.title}</b><small>{clip.by}</small></div>
                  <button className="icon-btn" title={clip.prime?.manual ? "Ouvre cet épisode sur Prime Video et partage-le depuis LC." : "Remettre cette vidéo dans la file"} aria-label="Remettre cette vidéo dans la file"
                    disabled={Boolean(clip.prime?.manual || clip.file && clip.file.expiresAt <= Date.now())}
                    onClick={() => void send(clip.file || clip.direct ? { action: "replay-file", key: clip.key } :
                      { action: "add", url: clip.twitch?.url ?? clipStream(clip)?.url ?? `https://youtu.be/${clip.id}?t=${clip.start}` })}><Plus size={16}/></button>
                </li>)}</ol> : <div className="panel-empty"><div className="empty-icon"><Clock3 size={25}/></div><b>La séance commence</b><p>Retrouve ici les vidéos déjà passées.</p></div>}
              </div>}
              {settingsSection === "reactions" && <div className="settings-section reaction-panel" data-signal-zone="reactions">
                {current ? <>
                  <div className="now-text"><h2>{current.title}</h2><p>Ajoutée par {current.by}</p></div>
                  <div className="reaction-box" aria-label="Réactions">
                    {reactions.map((emoji) => <button type="button" key={emoji} title={`Réagir ${emoji}`} className="emoji" onClick={() => void send({ action: "reaction", emoji })}>{emoji}</button>)}
                  </div>
                  {!!state?.reactions.length && <div className="recent-reactions" aria-live="polite">{state.reactions.slice(-4).map((reaction) => <span key={reaction.id}>{reaction.emoji} {reaction.author}</span>)}</div>}
                </> : <div className="panel-empty"><div className="empty-icon"><AudioLines size={25}/></div><b>Aucune vidéo en cours</b></div>}
              </div>}
          </> : <form onSubmit={submitRoom}>
            {dialog === "join" && <label>Lien ou code du salon<input required value={pendingCode} onChange={(event) => { const value = event.target.value.trim(); try { setPendingCode(new URL(value).searchParams.get("salon") || value); } catch { setPendingCode(value.toLowerCase()); } }} placeholder="Colle le lien d’invitation" maxLength={250}/></label>}
            {dialog === "create" && <label>Nom du salon<input value={roomTitle} maxLength={60} onChange={(event) => setRoomTitle(event.target.value)} placeholder="Mon salon"/></label>}
            {dialog === "create" && <label className="listing-choice"><input type="checkbox" checked={listNewRoom} onChange={(event) => setListNewRoom(event.target.checked)}/> Afficher dans la liste des salons</label>}
            <label>Ton pseudo<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ton prénom ou ton pseudo" maxLength={28} required/></label>
            {dialogError && <p role="alert" className="dialog-error">{dialogError}</p>}
            <button type="submit" className="button primary" disabled={busy}>{busy ? "Connexion…" : dialog === "join" ? "Entrer dans le salon" : "Créer le salon"}</button>
          </form>}
        </div>}
      </dialog>
    </RoomSurface>
  );
}
