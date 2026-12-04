"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { mediaRequest } from "./file-upload";

type VideoStatus = "loading" | "playing" | "blocked" | "finished" | { error: string };

export function BoardVideoPlayer({ endpoint, getToken, onFinished, onAspect }: {
  endpoint: string;
  getToken(): string;
  onFinished(): void;
  onAspect?(aspect: number): void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const playAttempt = useRef(0);
  const finished = useRef(false);
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState<VideoStatus>("loading");

  const play = useCallback(async (video: HTMLVideoElement) => {
    const attempt = ++playAttempt.current;
    video.muted = false;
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
      playAttempt.current++;
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [endpoint, getToken, play, retry]);

  function finish() {
    if (finished.current) return;
    finished.current = true;
    videoRef.current?.pause();
    setStatus("finished");
    onFinished();
  }

  if (status === "finished") return null;
  return <div className="room-board-video-player">
    <video ref={videoRef} className="room-board-video" playsInline preload="auto" aria-label="Vidéo temporaire du calque"
      onLoadedMetadata={({ currentTarget: { videoWidth, videoHeight } }) => {
        if (videoWidth && videoHeight) onAspect?.(videoWidth / videoHeight);
      }}
      onEnded={finish} onError={(event) => {
        if (!event.currentTarget.hasAttribute("src") || finished.current) return;
        playAttempt.current++;
        setStatus({ error: "Impossible de lire la vidéo." });
      }}/>
    {status !== "playing" && <div className="room-board-video-status" data-deposit-control>
      {status === "loading" && <span role="status">Chargement de la vidéo…</span>}
      {status === "blocked" && <button type="button" onClick={() => {
        if (videoRef.current) void play(videoRef.current);
      }}>Lire avec le son</button>}
      {typeof status === "object" && <>
        <span role="alert">{status.error}</span>
        <button type="button" onClick={() => { setStatus("loading"); setRetry((count) => count + 1); }}>Réessayer</button>
      </>}
      <button type="button" onClick={finish}>Fermer la vidéo</button>
    </div>}
  </div>;
}
