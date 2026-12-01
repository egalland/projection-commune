"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { availableRates, positionAt, videoLink, type Clip, type Playback } from "@/lib/projection";

type YoutubePlayer = {
  playVideo(): void;
  pauseVideo(): void;
  cueVideoById(input: { videoId: string; startSeconds: number }): void;
  cuePlaylist(input: { listType: "playlist"; list: string }): void;
  getPlaylist(): string[] | undefined;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getVideoUrl(): string;
  getPlaybackRate(): number;
  getAvailablePlaybackRates(): number[];
  setPlaybackRate(rate: number): void;
  getPlayerState(): number;
  destroy(): void;
};
type PlayerEvent = { target: YoutubePlayer; data: number };
type YoutubeAPI = { Player: new (frame: HTMLIFrameElement, config: { events: Record<string, (event: PlayerEvent) => void> }) => YoutubePlayer };
type YoutubeWindow = Window & { YT?: YoutubeAPI; onYouTubeIframeAPIReady?: () => void };
let apiPromise: Promise<YoutubeAPI> | undefined;

function youtubeAPI() {
  const page = window as YoutubeWindow;
  if (page.YT?.Player) return Promise.resolve(page.YT);
  apiPromise ??= new Promise<YoutubeAPI>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    const timeout = window.setTimeout(() => {
      script.remove();
      reject(new Error("YouTube ne répond pas."));
    }, 8500);
    page.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      if (page.YT?.Player) resolve(page.YT);
      else reject(new Error("Lecteur YouTube indisponible."));
    };
    script.onerror = () => {
      window.clearTimeout(timeout);
      script.remove();
      reject(new Error("Le lecteur YouTube n’a pas pu se charger."));
    };
    document.head.appendChild(script);
  }).catch((error) => {
    apiPromise = undefined;
    throw error;
  });
  return apiPromise;
}

function frameFor(host: HTMLDivElement, videoId?: string, playlistId?: string) {
  const query = new URLSearchParams({ enablejsapi: "1", origin: location.origin, controls: "1", playsinline: "1", rel: "0" });
  const frame = document.createElement("iframe");
  if (playlistId) query.set("list", playlistId);
  frame.src = `https://www.youtube.com/embed/${videoId || "videoseries"}?${query}`;
  frame.title = videoId ? "Lecteur vidéo YouTube" : "Aperçu de la playlist YouTube";
  frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
  frame.allowFullscreen = true;
  frame.referrerPolicy = "strict-origin-when-cross-origin";
  host.appendChild(frame);
  return frame;
}

export function PlaylistPreview({ id, onLoad, onError }: {
  id: string;
  onLoad(ids: string[]): void;
  onError(message: string): void;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const latest = useRef({ onLoad, onError });
  latest.current = { onLoad, onError };
  useEffect(() => {
    const host = slot.current;
    if (!host) return;
    const frame = frameFor(host, undefined, id);
    let player: YoutubePlayer | undefined;
    let active = true;
    let settled = false;
    let lastList = "";
    let repeated = 0;
    function inspect() {
      if (!active || settled) return;
      const entries = player?.getPlaylist()?.filter((value) => /^[\w-]{11}$/.test(value)) || [];
      if (!entries.length) return;
      const signature = entries.join();
      repeated = lastList === signature ? repeated + 1 : 0;
      lastList = signature;
      if (repeated < 2) return;
      settled = true;
      latest.current.onLoad(entries);
    }
    const timer = window.setInterval(inspect, 300);
    const timeout = window.setTimeout(() => {
      if (active && !settled) {
        latest.current.onError("YouTube n’a renvoyé aucune vidéo. Vérifie que la playlist est accessible par lien.");
      }
    }, 13500);
    youtubeAPI().then((api) => {
      if (!active) return;
      player = new api.Player(frame, {
        events: {
          onReady(event) {
            if (active && !event.target.getPlaylist()?.length) event.target.cuePlaylist({ listType: "playlist", list: id });
          },
          onStateChange: inspect,
        },
      });
    }).catch((error: Error) => {
      if (active) latest.current.onError(error.message);
    });
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearTimeout(timeout);
      player?.destroy();
      frame.remove();
    };
  }, [id]);

  return <div ref={slot} className="playlist-preview" />;
}

export type PlayerReading = { time: number; duration: number; rate: number; mode: number; drift: number };
export type PlayerHandle = {
  command(input?: { position?: number; playing?: boolean; rate?: number }): void;
  reading(): PlayerReading | null;
};
type Props = {
  clip: Clip;
  playback: Playback;
  offset: number;
  canControl: boolean;
  onReading(reading: PlayerReading): void;
  onVideoInfo(key: string, rates: number[], title: string): void;
  onNativePlayback(input: { position: number; playing?: boolean }, base: number): void;
  onNativeRate(rate: number): void;
  onEnded(duration: number): void;
  onBlocked(blocked: boolean): void;
  onError(message: string): void;
};
type Sample = { time: number; at: number; mode: number; rate: number };
type Guard = { until: number; changed: number };

export const Player = forwardRef<PlayerHandle, Props>(function Player(props, ref) {
  const slot = useRef<HTMLDivElement>(null);
  const player = useRef<YoutubePlayer>(null);
  const latest = useRef(props);
  const frame = useRef<HTMLIFrameElement>(null);
  const mediaKey = useRef("");
  const firstClip = useRef(props.clip);
  const ready = useRef(false);
  const blocked = useRef(false);
  const broken = useRef(false);
  const last = useRef<Sample | null>(null);
  const measured = useRef<PlayerReading | null>(null);
  const guard = useRef<Guard>({ until: 0, changed: 0 });
  const seekAt = useRef(0);
  const stateAt = useRef(0);
  const rateAt = useRef(0);
  const pendingNative = useRef<Guard>({ until: 0, changed: 0 });
  const awaitingCue = useRef(false);
  const cueAt = useRef(0);
  const divergedAt = useRef(0);
  const unavailableRate = useRef(0);
  const sentInfo = useRef("");
  latest.current = props;

  function expectedTime(now = Date.now()) {
    const { playback, offset } = latest.current;
    return positionAt(playback, now + offset);
  }

  function sameVideo(target: YoutubePlayer) {
    return mediaKey.current === latest.current.clip.key
      && videoLink(target.getVideoUrl() || "")?.id === latest.current.clip.id;
  }

  function sync(force?: { position?: number; playing?: boolean; rate?: number }, changed = false) {
    const target = player.current;
    if (!target || !ready.current || broken.current || awaitingCue.current || (!sameVideo(target) && !force)) return;
    const now = Date.now();
    const props = latest.current;
    const status = target.getPlayerState();
    const duration = target.getDuration() || 0;
    const actual = target.getCurrentTime() || 0;
    const expected = force?.position ?? expectedTime(now);
    const time = Math.max(0, duration ? Math.min(expected, duration) : expected);
    const playing = force?.playing ?? props.playback.playing;
    const rate = force?.rate ?? props.playback.rate;
    if (force) {
      blocked.current = false;
      props.onBlocked(false);
    }
    const knownRates = target.getAvailablePlaybackRates();
    if (target.getPlaybackRate() !== rate && knownRates?.includes(rate) && (force || changed || now - rateAt.current > 1000)) {
      rateAt.current = now;
      target.setPlaybackRate(rate);
    }
    const drift = Math.abs(actual - time);
    // A native seek in flight can report stale positions for several samples.
    // Avoid reissuing a seek while the player is still accepting the last one.
    if (force?.position !== undefined || (status !== 3 && drift > (playing ? 0.75 : 0.34)
      && (changed || now - seekAt.current > 1800)
      && (changed || !playing || now - stateAt.current > 900))) {
      seekAt.current = now;
      guard.current = { until: now + 950, changed: props.playback.changed };
      target.seekTo(time, true);
    }
    if (playing && !blocked.current && [0, 2, 5, -1].includes(status) && (force || changed || now - stateAt.current > 850)) {
      stateAt.current = now;
      target.playVideo();
    }
    if (!playing && (status === 1 || status === 3) && (force || changed || now - stateAt.current > 700)) {
      stateAt.current = now;
      target.pauseVideo();
    }
  }

  useImperativeHandle(ref, () => ({
    command(input = {}) {
      guard.current = { until: Date.now() + 1000, changed: latest.current.playback.changed };
      sync(input);
    },
    reading() { return measured.current; },
  }));

  function loadClip(target: YoutubePlayer, recover = false) {
    const { clip } = latest.current;
    if (!recover && mediaKey.current === clip.key) return;
    mediaKey.current = clip.key;
    broken.current = false;
    blocked.current = false;
    last.current = null;
    measured.current = null;
    sentInfo.current = "";
    seekAt.current = 0;
    stateAt.current = 0;
    rateAt.current = 0;
    awaitingCue.current = true;
    divergedAt.current = 0;
    cueAt.current = Date.now();
    latest.current.onBlocked(false);
    target.cueVideoById({ videoId: clip.id, startSeconds: Math.floor(expectedTime()) });
    guard.current = { until: Date.now() + 950, changed: latest.current.playback.changed };
  }

  function readPlayer() {
    const target = player.current;
    if (!target || !ready.current) return;
    const props = latest.current;
    if (mediaKey.current !== props.clip.key) loadClip(target);
    if (broken.current) return;
    if (!sameVideo(target)) {
      // Native YouTube recommendations can replace the video inside the iframe.
      // Keep the room's video authoritative, including for the host.
      const id = videoLink(target.getVideoUrl() || "")?.id;
      if (id && id !== props.clip.id) {
        const now = Date.now();
        divergedAt.current ||= now;
        if (now - divergedAt.current >= 700 && now - cueAt.current >= 3000) loadClip(target, true);
      }
      return;
    }
    divergedAt.current = 0;
    const mode = target.getPlayerState();
    const duration = target.getDuration() || 0;
    if (awaitingCue.current) {
      if (mode !== 5 && mode !== 2 && mode !== 1) return;
      awaitingCue.current = false;
      sync(undefined, true);
      return;
    }
    const time = target.getCurrentTime() || 0;
    const rate = target.getPlaybackRate() || 1;
    const at = Date.now();
    const rates = availableRates(target.getAvailablePlaybackRates());
    const iframeTitle = frame.current?.title || "";
    const title = iframeTitle === "Lecteur vidéo YouTube" || iframeTitle === "YouTube video player" ? "" : iframeTitle;
    const signature = `${props.clip.key}:${rates.join()}:${title}`;
    if (duration && sentInfo.current !== signature) {
      sentInfo.current = signature;
      props.onVideoInfo(props.clip.key, rates, title);
    }
    const drift = time - Math.min(expectedTime(at), duration || Infinity);
    measured.current = { time, duration, rate, drift, mode };
    props.onReading(measured.current);
    const previous = last.current;
    last.current = { time, at, mode, rate };
    const recentCommand = at < guard.current.until;
    const waiting = pendingNative.current.changed === props.playback.changed && at < pendingNative.current.until;
    if (waiting || (recentCommand && guard.current.changed === props.playback.changed)) return;
    const elapsed = previous ? (at - previous.at) / 1000 : 0;
    const difference = previous ? time - previous.time : 0;
    const expectedMovement = previous?.mode === 1 && mode === 1 ? elapsed * rate : 0;
    const canSeek = previous && elapsed < 1.5 && [1, 2, 3].includes(previous.mode) && [1, 2, 3].includes(mode);
    const jump = canSeek && Math.abs(difference - expectedMovement) > 0.70
      && Math.abs(drift) > 0.47 && at - seekAt.current > 1550;
    if (props.canControl && jump && duration) {
      pendingNative.current = { until: at + 2400, changed: props.playback.changed };
      props.onNativePlayback({ position: time }, props.playback.changed);
      return;
    }
    if (mode === 0 && duration && props.playback.playing && expectedTime(at) >= duration - 3) {
      props.onEnded(duration);
      return;
    }
    sync();
  }

  useEffect(() => {
    const host = slot.current;
    if (!host) return;
    const node = frameFor(host, firstClip.current.id);
    frame.current = node;
    mediaKey.current = firstClip.current.key;
    let active = true;
    const startup = window.setTimeout(() => {
      if (active && !ready.current) latest.current.onError("Le lecteur YouTube ne répond pas.");
    }, 14000);
    youtubeAPI().then((api) => {
      if (!active) return;
      player.current = new api.Player(node, {
        events: {
          onReady(event) {
            if (!active) return;
            ready.current = true;
            if (latest.current.clip.key !== mediaKey.current) loadClip(event.target);
            else sync(undefined, true);
          },
          onStateChange(event) {
            if (!active || !ready.current || !sameVideo(event.target)) return;
            if (awaitingCue.current) {
              readPlayer();
              return;
            }
            const now = Date.now();
            const props = latest.current;
            if (event.data === 1) {
              blocked.current = false;
              props.onBlocked(false);
            }
            if (event.data === 0) {
              readPlayer();
              return;
            }
            if (event.data !== 1 && event.data !== 2) return;
            if ((event.data === 1) === props.playback.playing) return;
            if (now < guard.current.until || now - stateAt.current < 550 || now - seekAt.current < 1200) return;
            if (props.canControl) {
              pendingNative.current = { until: now + 2400, changed: props.playback.changed };
              props.onNativePlayback({ position: event.target.getCurrentTime(), playing: event.data === 1 }, props.playback.changed);
            } else sync(undefined, true);
          },
          onPlaybackRateChange(event) {
            if (!active || awaitingCue.current || !sameVideo(event.target)) return;
            const props = latest.current;
            const now = Date.now();
            if (event.data === props.playback.rate || now - rateAt.current < 800 || now < guard.current.until
              || event.data === unavailableRate.current && now < pendingNative.current.until) return;
            if (props.canControl && event.target.getAvailablePlaybackRates()?.includes(event.data) && event.data <= 2) {
              unavailableRate.current = event.data;
              pendingNative.current = { until: now + 2400, changed: props.playback.changed };
              props.onNativeRate(event.data);
            } else sync(undefined, true);
          },
          onAutoplayBlocked() {
            if (!active) return;
            blocked.current = true;
            latest.current.onBlocked(true);
          },
          onError(event) {
            if (!active || (ready.current && videoLink(event.target.getVideoUrl() || "")?.id && !sameVideo(event.target))) return;
            broken.current = true;
            const errors: Record<number, string> = {
              100: "Cette vidéo est privée ou a été supprimée.",
              101: "Le propriétaire de la vidéo a désactivé la lecture intégrée.",
              150: "Le propriétaire de la vidéo a désactivé la lecture intégrée.",
              153: "YouTube n’a pas pu identifier le site depuis ce navigateur.",
            };
            latest.current.onError(errors[event.data] || "YouTube ne peut pas lire cette vidéo ici.");
          },
        },
      });
    }).catch((error: Error) => {
      if (active) latest.current.onError(error.message);
    });
    const timer = window.setInterval(readPlayer, 230);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearTimeout(startup);
      player.current?.destroy();
      node.remove();
      player.current = null;
      ready.current = false;
      blocked.current = false;
      broken.current = false;
    };
  }, []);

  useEffect(() => {
    if (player.current && ready.current) loadClip(player.current);
  }, [props.clip.key]);

  useEffect(() => {
    if (pendingNative.current.changed !== props.playback.changed) pendingNative.current.until = 0;
    sync(undefined, true);
  }, [props.playback.changed]);

  return <div ref={slot} className="youtube-player" />;
});
