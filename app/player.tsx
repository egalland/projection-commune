"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { positionAt, type Playback } from "@/lib/projection";

type YoutubePlayer = {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  setVolume(volume: number): void;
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

export type PlayerHandle = {
  sync(position?: number, playing?: boolean): void;
  duration(): number;
};
type Props = {
  id: string;
  playback: Playback;
  offset: number;
  volume: number;
  onDuration(duration: number): void;
  onEnded(duration: number): void;
  onBlocked(blocked: boolean): void;
  onError(message: string): void;
};

export const Player = forwardRef<PlayerHandle, Props>(function Player(props, ref) {
  const slot = useRef<HTMLDivElement>(null);
  const player = useRef<YoutubePlayer>(null);
  const latest = useRef(props);
  const blocked = useRef(false);
  const broken = useRef(false);
  const ready = useRef(false);
  const lastSeek = useRef(0);
  latest.current = props;

  function reconcile(force?: { position?: number; playing?: boolean }) {
    const target = player.current;
    if (!target || !ready.current || broken.current) return;
    if (force) {
      blocked.current = false;
      latest.current.onBlocked(false);
    }
    const { playback, offset } = latest.current;
    const duration = target.getDuration() || 0;
    if (duration) latest.current.onDuration(duration);
    const expected = force?.position ?? positionAt(playback, Date.now() + offset);
    const time = duration ? Math.min(expected, duration) : expected;
    const playing = force?.playing ?? playback.playing;
    const state = target.getPlayerState();
    const drift = Math.abs(target.getCurrentTime() - time);
    if ((force?.position !== undefined || (state !== 3 && drift > (playing ? 1.65 : 0.65))) && (force || Date.now() - lastSeek.current > 2400)) {
      target.seekTo(time, true);
      lastSeek.current = Date.now();
    }
    if (playing && !blocked.current && [0, 2, 5, -1].includes(state)) target.playVideo();
    if (!playing && (state === 1 || state === 3)) target.pauseVideo();
  }

  useImperativeHandle(ref, () => ({
    sync(position, playing) { reconcile({ position, playing }); },
    duration() { return player.current?.getDuration() || 0; },
  }));

  useEffect(() => {
    const host = slot.current;
    if (!host) return;
    const frame = document.createElement("iframe");
    const query = new URLSearchParams({
      enablejsapi: "1", origin: location.origin, controls: "0", playsinline: "1", rel: "0",
      start: String(Math.floor(positionAt(latest.current.playback, Date.now() + latest.current.offset))),
    });
    frame.src = `https://www.youtube.com/embed/${props.id}?${query}`;
    frame.title = "Lecteur vidéo YouTube";
    frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    host.appendChild(frame);
    let active = true;
    youtubeAPI().then((api) => {
      if (!active) return;
      player.current = new api.Player(frame, {
        events: {
          onReady(event) {
            if (!active) return;
            ready.current = true;
            event.target.setVolume(latest.current.volume);
            reconcile();
          },
          onStateChange(event) {
            if (!active) return;
            if (event.data === 1) {
              blocked.current = false;
              latest.current.onBlocked(false);
              latest.current.onDuration(event.target.getDuration());
              if (!latest.current.playback.playing) reconcile();
            }
            if (event.data === 0) latest.current.onEnded(event.target.getDuration());
          },
          onAutoplayBlocked() {
            if (!active) return;
            blocked.current = true;
            latest.current.onBlocked(true);
          },
          onError(event) {
            if (!active) return;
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
    const timer = window.setInterval(reconcile, 1400);
    return () => {
      active = false;
      window.clearInterval(timer);
      player.current?.destroy();
      frame.remove();
      player.current = null;
      ready.current = false;
      blocked.current = false;
      broken.current = false;
    };
  }, [props.id]);

  useEffect(() => {
    if (ready.current) player.current?.setVolume(props.volume);
  }, [props.volume]);

  useEffect(() => { reconcile(); }, [props.playback.changed, props.playback.playing]);

  return <div ref={slot} className="youtube-player" />;
});
