"use client";

import { Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { mediaRequest } from "./file-upload";

type VideoStatus = "loading" | "playing" | "blocked" | { error: string };
type VideoAudio = { level: number; muted: boolean };

const boardVideoAudioKey = "projection-board-video-audio";
const defaultAudio: VideoAudio = { level: 100, muted: false };
let lastAudio = defaultAudio;

function readAudio(): VideoAudio {
  if (typeof window === "undefined") return defaultAudio;
  try {
    const stored = window.sessionStorage.getItem(boardVideoAudioKey);
    if (stored) {
      const { level, muted } = JSON.parse(stored) as VideoAudio;
      if (Number.isInteger(level) && level > 0 && level <= 100 && typeof muted === "boolean") return { level, muted };
    }
  } catch {
    // Keep audio controls usable when session storage is disabled.
  }
  return lastAudio;
}

export function useBoardVideoAudio() {
  const [audio, setAudio] = useState(readAudio);
  function changeAudio(next: VideoAudio) {
    setAudio(next);
    lastAudio = next;
    try { window.sessionStorage.setItem(boardVideoAudioKey, JSON.stringify(next)); } catch {}
  }
  return [audio, changeAudio] as const;
}

export function BoardVideoAudioControls({ audio, onChange }: { audio: VideoAudio; onChange(next: VideoAudio): void }) {
  const volume = audio.muted ? 0 : audio.level;
  const label = audio.muted ? "Rétablir le son des vidéos du calque" : "Couper le son des vidéos du calque";
  return <div className="room-board-video-audio" role="group" aria-label="Son des vidéos du calque" data-deposit-control
    onContextMenu={(event) => event.stopPropagation()}>
    <button className="icon-btn" type="button" aria-label={label} title={label}
      onClick={() => onChange({ ...audio, muted: !audio.muted })}>
      {audio.muted ? <VolumeX size={15} aria-hidden="true"/> : <Volume2 size={15} aria-hidden="true"/>}
    </button>
    <label htmlFor="board-video-volume">Son des vidéos</label>
    <input id="board-video-volume" type="range" min="0" max="100" step="1" value={volume} aria-label="Volume des vidéos du calque"
      aria-valuetext={`${volume} %`} onChange={(event) => {
        const level = Number(event.currentTarget.value);
        onChange(level ? { level, muted: false } : { ...audio, muted: true });
      }}/>
  </div>;
}

export function BoardVideoPlayer({ endpoint, getToken, onFinished, onAspect, audio, sharedMuted, loop, playbackEpoch }: {
  endpoint: string;
  getToken(): string;
  onFinished(): void;
  onAspect?(aspect: number): void;
  audio: VideoAudio;
  sharedMuted: boolean;
  loop: boolean;
  playbackEpoch: number;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const playAttempt = useRef<symbol | null>(null);
  const finished = useRef(false);
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState<VideoStatus>("loading");
  const settings = useRef({ audio, sharedMuted, playbackEpoch });

  const play = useCallback(async (video: HTMLVideoElement) => {
    const attempt = Symbol();
    playAttempt.current = attempt;
    const { audio, sharedMuted } = settings.current;
    video.muted = sharedMuted || audio.muted;
    video.volume = audio.level / 100;
    try {
      await video.play();
      if (attempt === playAttempt.current && !finished.current) setStatus("playing");
    } catch (error) {
      if (attempt !== playAttempt.current || finished.current) return;
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        setStatus("blocked");
      } else {
        setStatus({ error: "Impossible de lire la vidéo." });
      }
    }
  }, []);

  useLayoutEffect(() => {
    const previous = settings.current;
    settings.current = { audio, sharedMuted, playbackEpoch };
    const newPlayback = finished.current && previous.playbackEpoch !== playbackEpoch;
    if (newPlayback) finished.current = false;
    const video = videoRef.current;
    if (!video) return;
    video.muted = sharedMuted || audio.muted;
    video.volume = audio.level / 100;
    const changed = previous.audio !== audio || previous.sharedMuted !== sharedMuted;
    const resume = changed && (status === "blocked" || (status === "playing" && video.paused && !video.ended));
    if (video.hasAttribute("src") && (newPlayback || resume)) void play(video);
  }, [audio, play, sharedMuted, playbackEpoch, status]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const controller = new AbortController();
    async function openVideo() {
      try {
        const { url } = await mediaRequest<{ url: string }>(endpoint, getToken(), {
          body: { action: "access" },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (controller.signal.aborted || finished.current || !video) return;
        video.src = url;
        void play(video);
      } catch (error) {
        if (controller.signal.aborted || finished.current) return;
        setStatus({ error: error instanceof Error ? error.message : "Impossible d’ouvrir la vidéo." });
      }
    }
    void openVideo();
    return () => {
      controller.abort();
      playAttempt.current = null;
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [endpoint, getToken, play, retry]);

  function finish() {
    if (finished.current) return;
    finished.current = true;
    videoRef.current?.pause();
    onFinished();
  }

  return <div className="room-board-video-player">
    <video ref={videoRef} className="room-board-video" playsInline loop={loop} preload="auto" aria-label="Vidéo temporaire du calque"
      onLoadedMetadata={({ currentTarget: { videoWidth, videoHeight } }) => {
        if (videoWidth && videoHeight) onAspect?.(videoWidth / videoHeight);
      }}
      onEnded={loop ? undefined : finish} onError={(event) => {
        if (!event.currentTarget.hasAttribute("src") || finished.current) return;
        playAttempt.current = null;
        setStatus({ error: "Impossible de lire la vidéo." });
      }}/>
    {status !== "playing" && <div className="room-board-video-status" data-deposit-control>
      {status === "loading" && <span role="status">Chargement de la vidéo…</span>}
      {status === "blocked" && <button type="button" onClick={() => {
        if (videoRef.current) void play(videoRef.current);
      }}>{sharedMuted || audio.muted ? "Lancer sans son" : "Lire avec le son"}</button>}
      {typeof status === "object" && <>
        <span role="alert">{status.error}</span>
        <button type="button" onClick={() => { setStatus("loading"); setRetry((count) => count + 1); }}>Réessayer</button>
      </>}
      <button type="button" onClick={finish}>Fermer la vidéo</button>
    </div>}
  </div>;
}
