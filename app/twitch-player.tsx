"use client";

import { forwardRef, useEffect, useId, useImperativeHandle, useRef } from "react";
import { positionAt, twitchVideoLimit, type Clip, type Playback } from "@/lib/projection";
import type { PlayerHandle, PlayerReading, YoutubeSound } from "./player";

type PlaybackChange = { position?: number; playing?: boolean };
type TwitchEvent = "READY" | "PLAY" | "PLAYING" | "PAUSE" | "SEEK" | "PLAYBACK_BLOCKED" | "ENDED" | "ONLINE" | "OFFLINE" | "ERROR";
type Listener = (payload?: unknown) => void;
type TwitchTarget = {
  addEventListener(event: string, handler: Listener): void;
  destroy?(): void;
  play(): void;
  pause(): void;
  seek(time: number): void;
  isPaused(): boolean;
  getEnded(): boolean;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState?(): { playback?: string };
  getMuted(): boolean;
  getVolume(): number;
  setMuted(muted: boolean): void;
  setVolume(level: number): void;
};
type TwitchOptions = {
  width: string; height: string; parent: string[]; autoplay: boolean; muted: boolean;
  channel?: string; video?: string; time?: string;
};
type TwitchConstructor = (new (id: string, options: TwitchOptions) => TwitchTarget) & Partial<Record<TwitchEvent, string>>;
type TwitchWindow = Window & { Twitch?: { Player?: TwitchConstructor } };

const twitchOrigin = "https://player.twitch.tv";
const rateMessage = "projection-twitch-vod";
let sdkPromise: Promise<TwitchConstructor> | undefined;

function twitchSDK() {
  const page = window as TwitchWindow;
  if (page.Twitch?.Player) return Promise.resolve(page.Twitch.Player);
  sdkPromise ??= new Promise<TwitchConstructor>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      window.clearTimeout(timeout);
      script.remove();
      reject(new Error("Le lecteur Twitch n’a pas pu se charger."));
    };
    const timeout = window.setTimeout(fail, 8500);
    script.src = `${twitchOrigin}/js/embed/v1.js`;
    script.onload = () => {
      if (!page.Twitch?.Player) { fail(); return; }
      window.clearTimeout(timeout);
      resolve(page.Twitch.Player);
    };
    script.onerror = fail;
    document.head.appendChild(script);
  }).catch((error) => { sdkPromise = undefined; throw error; });
  return sdkPromise;
}

function twitchTime(seconds: number) {
  const total = Math.floor(Math.max(0, seconds));
  return `${Math.floor(total / 3600)}h${Math.floor(total % 3600 / 60)}m${total % 60}s`;
}

function seekPosition(payload: unknown) {
  if (typeof payload === "number") return Number.isFinite(payload) && payload >= 0 ? payload : undefined;
  if (payload && typeof payload === "object") {
    for (const key of ["position", "timestamp", "currentTime", "time"] as const) {
      const value = (payload as Record<string, unknown>)[key];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
    }
  }
}

type Props = {
  clip: Clip;
  playback: Playback;
  offset: number;
  canControl: boolean;
  sound: YoutubeSound | null;
  onSound?(sound: YoutubeSound): void;
  onReading(reading: PlayerReading): void;
  onNativePlayback(input: PlaybackChange, base: number): void;
  onEnded(duration: number): void;
  onBlocked(blocked: boolean): void;
  onError(message: string): void;
  onRateSupport?(available: boolean): void;
  onVideoDuration?(duration: number): Promise<boolean>;
};

type Controller = {
  command(input?: PlaybackChange): void;
  sync(): void;
  setSound(sound: YoutubeSound): void;
};

export const TwitchPlayer = forwardRef<PlayerHandle, Props>(function TwitchPlayer(props, ref) {
  const slot = useRef<HTMLDivElement>(null);
  const id = useId();
  const latest = useRef(props);
  const controller = useRef<Controller>(null);
  const reading = useRef<PlayerReading>(null);
  const flow = props.clip.twitch?.kind;
  const clipId = props.clip.id;
  const clipKey = props.clip.key;
  latest.current = props;

  useImperativeHandle(ref, () => ({
    command(input = {}) { controller.current?.command(input); },
    reading() { return reading.current; },
    activateSound() { controller.current?.command({ playing: true }); },
    setSound(sound) { controller.current?.setSound(sound); },
  }), []);

  useEffect(() => {
    const host = slot.current;
    if (!host || !flow) return;
    const targetHost = host;
    const vod = flow === "video";
    let active = true;
    let player: TwitchTarget | undefined;
    let ready = false;
    let blocked = false;
    let offline = false;
    let localPlaying = false;
    let ended = false;
    let applied = -1;
    let pending: { base: number; until: number; playing?: boolean } | undefined;
    let anticipatedMode: { value: boolean; until: number } | undefined;
    let anticipatedSeek: { position: number; until: number } | undefined;
    let queued: PlaybackChange | undefined;
    let changesTimer: number | undefined;
    let seekTimer: number | undefined;
    let reportedSound: YoutubeSound | undefined;
    let soundUntil = 0;
    let rateFrame: Window | null = null;
    let observedRate = 1;
    let rateAvailable = false;
    let rateSeenAt = 0;
    let rateProbeAt = 0;
    let reportedDuration: number | undefined;
    let durationRetryAt = 0;
    reading.current = null;

    function setBlocked(value: boolean) {
      if (blocked === value) return;
      blocked = value;
      latest.current.onBlocked(value);
    }

    function setSound(sound: YoutubeSound) {
      if (!player || !ready || (reportedSound?.level === sound.level && reportedSound.muted === sound.muted)) return;
      reportedSound = sound;
      soundUntil = Date.now() + 700;
      player.setMuted(sound.muted);
      player.setVolume(Math.min(1, Math.max(0, sound.level / 100)));
    }

    function wantedTime() {
      const { playback, offset } = latest.current;
      return positionAt(playback, Date.now() + offset);
    }

    function setRateSupport(available: boolean) {
      if (rateAvailable === available) return;
      rateAvailable = available;
      latest.current.onRateSupport?.(available);
    }

    function probeRate(rate: number, now: number) {
      const frame = Array.from(targetHost.querySelectorAll("iframe"))
        .find((element) => element.src.startsWith(`${twitchOrigin}/`))?.contentWindow ?? null;
      if (rateFrame !== frame) {
        rateFrame = frame;
        observedRate = 1;
        rateSeenAt = 0;
        rateProbeAt = 0;
      }
      setRateSupport(Boolean(frame && now - rateSeenAt < 4000));
      if (!frame || now - rateProbeAt < 450) return;
      rateProbeAt = now;
      const change = rateAvailable && observedRate !== rate;
      frame.postMessage({ type: rateMessage, action: change ? "rate" : "state", id: clipId, ...(change ? { rate } : {}) }, twitchOrigin);
    }

    function receiveRate(event: MessageEvent) {
      if (event.origin !== twitchOrigin || !rateFrame || event.source !== rateFrame) return;
      const data = event.data;
      if (data?.type !== `${rateMessage}-state` || data.id !== clipId || typeof data.rate !== "number"
        || !Number.isFinite(data.rate) || data.rate <= 0) return;
      observedRate = data.rate;
      rateSeenAt = Date.now();
      setRateSupport(true);
    }

    function sync(input?: PlaybackChange) {
      if (!player || !ready || offline) return;
      const { playback } = latest.current;
      const now = Date.now();
      if (vod) probeRate(playback.rate, now);
      if (pending && (pending.base !== playback.changed || now >= pending.until)) pending = undefined;
      if (!input && (queued || pending || seekTimer !== undefined)) return;
      const changed = applied !== playback.changed;
      applied = playback.changed;
      const playing = input?.playing ?? playback.playing;
      if (input) setBlocked(false);
      const buffering = player.getPlayerState?.()?.playback === "Buffering";
      if (vod) {
        const duration = player.getDuration();
        const time = player.getCurrentTime();
        const expected = input?.position ?? wantedTime();
        if (duration > 0) {
          const position = Math.min(duration, Math.max(0, expected));
          const drift = Math.abs(time - position);
          const matchingRate = playback.rate === (rateAvailable ? observedRate : 1);
          if (input?.position !== undefined || (!buffering && (matchingRate || changed) && drift > (playing ? 1.15 : 0.4)
            && (changed || !anticipatedSeek || now >= anticipatedSeek.until))) {
            anticipatedSeek = { position, until: now + 1900 };
            window.clearTimeout(seekTimer);
            seekTimer = undefined;
            player.seek(position);
          }
        }
        if (player.getEnded() && expected >= duration - 0.4) return;
      }
      if ((!input && blocked && playing) || playing === localPlaying) return;
      if (!input && anticipatedMode?.value === playing && now < anticipatedMode.until) return;
      anticipatedMode = { value: playing, until: now + 1700 };
      if (playing) player.play();
      else player.pause();
    }

    function flush() {
      changesTimer = undefined;
      if (!queued || !ready || !active) return;
      if (!latest.current.canControl) {
        queued = undefined;
        sync();
        return;
      }
      const base = latest.current.playback.changed;
      if (pending?.base === base && Date.now() < pending.until) {
        changesTimer = window.setTimeout(flush, 150);
        return;
      }
      const change = queued;
      queued = undefined;
      // The room will echo an updated timestamp. Keep the local action visible
      // during that round trip, and recover if the command is rejected.
      pending = { base, until: Date.now() + 1900, playing: change.playing };
      latest.current.onNativePlayback(change, base);
    }

    function report(change: PlaybackChange) {
      if (!latest.current.canControl) { sync(); return; }
      queued = { ...queued, ...change };
      window.clearTimeout(changesTimer);
      changesTimer = window.setTimeout(flush, 100);
    }

    function reportMode(playing: boolean) {
      localPlaying = playing;
      if (playing) { ended = false; setBlocked(false); }
      if (offline || !ready || (!playing && (ended || player?.getEnded()))) return;
      if (anticipatedMode?.value === playing && Date.now() < anticipatedMode.until) {
        anticipatedMode = undefined;
        return;
      }
      const { playback } = latest.current;
      const sent = pending?.base === playback.changed ? pending.playing : undefined;
      if (!playing && document.hidden && queued?.playing !== true && sent !== true) return;
      if (playing === (queued?.playing ?? sent ?? playback.playing)) return;
      report({ playing });
    }

    function reportSeek(payload?: unknown) {
      if (!vod || !ready || !player) return;
      const position = seekPosition(payload);
      const predicted = anticipatedSeek;
      if (predicted && position !== undefined && Date.now() < predicted.until && Math.abs(position - predicted.position) < 1.2) return;
      window.clearTimeout(seekTimer);
      seekTimer = window.setTimeout(() => {
        seekTimer = undefined;
        if (!player || !ready || !active) return;
        const time = position ?? player.getCurrentTime();
        if (predicted && Date.now() < predicted.until && Math.abs(time - predicted.position) < 1.2) return;
        if (Number.isFinite(time) && Math.abs(time - wantedTime()) > 0.35) report({ position: time });
      }, 170);
    }

    function snapshot() {
      if (!ready || !player) return;
      const now = Date.now();
      const time = vod ? player.getCurrentTime() || 0 : 0;
      const duration = vod ? player.getDuration() || 0 : 0;
      const drift = vod ? time - Math.min(wantedTime(), duration || Infinity) : 0;
      const published = latest.current.clip.twitch;
      const normalizedDuration = Math.round(duration * 1000) / 1000;
      if (published?.kind === "video" && normalizedDuration > 0 && normalizedDuration <= twitchVideoLimit
        && normalizedDuration !== reportedDuration && normalizedDuration !== published.duration && now >= durationRetryAt
        && latest.current.onVideoDuration) {
        reportedDuration = normalizedDuration;
        void latest.current.onVideoDuration(normalizedDuration).then((success) => {
          if (!success && reportedDuration === normalizedDuration) {
            reportedDuration = undefined;
            durationRetryAt = Date.now() + 2500;
          }
        });
      }
      reading.current = { time, duration, rate: rateAvailable ? observedRate : 1,
        mode: offline ? -1 : ended ? 0 : localPlaying ? 1 : 2, drift };
      latest.current.onReading(reading.current);
      if (now >= soundUntil && latest.current.onSound) {
        const level = Math.round(player.getVolume() * 100);
        const muted = player.getMuted();
        if (Number.isFinite(level) && typeof muted === "boolean" &&
          (reportedSound?.level !== level || reportedSound.muted !== muted)) {
          reportedSound = { level, muted };
          latest.current.onSound(reportedSound);
        }
      }
      sync();
    }

    controller.current = { command: (input = {}) => sync(input), sync: () => sync(), setSound };
    if (vod) window.addEventListener("message", receiveRate);
    const startup = window.setTimeout(() => {
      if (active && !ready) latest.current.onError("Le lecteur Twitch ne répond pas.");
    }, 14000);
    const samples = window.setInterval(snapshot, 320);

    twitchSDK().then((Player) => {
      if (!active) return;
      const source = vod ? { video: `v${clipId}`, time: twitchTime(wantedTime()) } : { channel: clipId };
      player = new Player(id, {
        ...source, width: "100%", height: "100%", parent: [location.hostname],
        autoplay: false, muted: Boolean(latest.current.sound?.muted),
      });
      const on = (event: TwitchEvent, listener: Listener) => {
        const name = Player[event];
        if (name) player?.addEventListener(name, (payload) => { if (active) listener(payload); });
      };
      on("READY", () => {
        window.clearTimeout(startup);
        ready = true;
        latest.current.onError("");
        const sound = latest.current.sound;
        if (sound) setSound(sound);
        snapshot();
      });
      on("PLAY", () => reportMode(true));
      on("PLAYING", () => setBlocked(false));
      on("PAUSE", () => reportMode(false));
      on("SEEK", reportSeek);
      on("PLAYBACK_BLOCKED", () => { localPlaying = false; anticipatedMode = undefined; setBlocked(true); });
      on("OFFLINE", () => {
        if (vod) return;
        offline = true;
        localPlaying = false;
        queued = undefined;
        window.clearTimeout(changesTimer);
        changesTimer = undefined;
        snapshot();
      });
      on("ONLINE", () => { offline = false; anticipatedMode = undefined; snapshot(); });
      on("ENDED", () => {
        ended = true;
        localPlaying = false;
        const duration = vod ? player?.getDuration() || 0 : 0;
        if (vod && duration && latest.current.playback.playing) latest.current.onEnded(duration);
      });
      on("ERROR", () => latest.current.onError("Twitch n’a pas pu lire ce contenu."));
    }).catch((error: Error) => {
      if (active) latest.current.onError(error.message);
    });

    return () => {
      active = false;
      if (vod) {
        window.removeEventListener("message", receiveRate);
        setRateSupport(false);
      }
      controller.current = null;
      reading.current = null;
      window.clearTimeout(startup);
      window.clearTimeout(changesTimer);
      window.clearTimeout(seekTimer);
      window.clearInterval(samples);
      player?.destroy?.();
      targetHost.replaceChildren();
    };
  }, [clipId, clipKey, flow, id]);

  useEffect(() => { controller.current?.sync(); }, [props.playback.changed, props.offset]);
  useEffect(() => {
    if (props.sound) controller.current?.setSound(props.sound);
  }, [props.sound]);

  return <div id={id} ref={slot} className="twitch-player"/>;
});
