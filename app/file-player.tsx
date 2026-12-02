"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { mediaPath } from "@/lib/film-format";
import { positionAt, type Playback } from "@/lib/projection";
import type { PlayerHandle, PlayerReading } from "./player";
import { mediaRequest } from "./file-upload";

type Props = {
  code: string; id: string; title: string; playback: Playback; offset: number; volume: number;
  getToken(): string;
  onReading(value: PlayerReading): void;
  onEnded(duration: number): void;
  onBlocked(blocked: boolean): void;
  onError(message: string): void;
};

export const FilePlayer = forwardRef<PlayerHandle, Props>(function FilePlayer(props, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const latest = useRef(props);
  const [url, setUrl] = useState("");
  const applied = useRef<number | null>(null);
  const attemptedPlay = useRef<number | null>(null);
  const localCommandUntil = useRef(0);
  const lastSeek = useRef(0);
  latest.current = props;

  function read(): PlayerReading | null {
    const node = video.current;
    if (!node || !Number.isFinite(node.duration)) return null;
    const { playback, offset } = latest.current;
    const target = Math.min(node.duration, positionAt(playback, Date.now() + offset));
    return {
      time: node.currentTime, duration: node.duration, rate: node.playbackRate,
      mode: node.ended ? 0 : node.paused ? 2 : node.readyState < 3 ? 3 : 1,
      drift: node.currentTime - target,
    };
  }

  function play(node: HTMLVideoElement, revision: number) {
    attemptedPlay.current = revision;
    void node.play().then(() => latest.current.onBlocked(false)).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "NotAllowedError" && latest.current.playback.playing) {
        latest.current.onBlocked(true);
      }
    });
  }

  function sync(force = false) {
    const node = video.current;
    if (!node || !Number.isFinite(node.duration)) return;
    const { playback, offset, onBlocked, onReading } = latest.current;
    const now = Date.now();
    const changed = applied.current !== playback.changed;
    if (force || changed || now >= localCommandUntil.current) {
      applied.current = playback.changed;
      if (changed) localCommandUntil.current = 0;
      const target = Math.max(0, Math.min(node.duration, positionAt(playback, now + offset)));
      const tolerance = playback.playing ? 0.85 : 0.15;
      if (!node.seeking && (target < node.duration || !playback.playing) &&
          Math.abs(node.currentTime - target) > (changed ? 0.12 : tolerance) &&
          (force || changed || now - lastSeek.current >= 650)) {
        node.currentTime = target;
        lastSeek.current = now;
      }
      if (node.playbackRate !== playback.rate) node.playbackRate = playback.rate;
      if (playback.playing && node.paused && target < node.duration && attemptedPlay.current !== playback.changed) {
        play(node, playback.changed);
      } else if (!playback.playing) {
        if (!node.paused) node.pause();
        if (changed) onBlocked(false);
      }
    }
    const reading = read();
    if (reading) onReading(reading);
  }

  useImperativeHandle(ref, () => ({
    reading: read,
    command(input) {
      const node = video.current;
      if (!node || !Number.isFinite(node.duration)) return;
      const { playback, onBlocked } = latest.current;
      localCommandUntil.current = Date.now() + 1800;
      if (input?.position !== undefined) {
        node.currentTime = Math.max(0, Math.min(node.duration, input.position));
        lastSeek.current = Date.now();
      }
      if (input?.rate !== undefined) node.playbackRate = input.rate;
      if (input?.playing === true) play(node, playback.changed);
      else if (input?.playing === false) { node.pause(); onBlocked(false); }
    },
  }));

  useEffect(() => {
    const controller = new AbortController();
    mediaRequest<{ url: string }>(mediaPath(props.code, props.id), props.getToken(), {
      body: { action: "access" }, signal: controller.signal,
    }).then(({ url }) => setUrl(url)).catch((error: unknown) => {
      if (!controller.signal.aborted) latest.current.onError(error instanceof Error ? error.message : "Impossible d’ouvrir le fichier.");
    });
    const timer = window.setInterval(sync, 300);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [props.code, props.id, props.getToken]);

  useEffect(() => { sync(); }, [props.playback.changed]);
  useEffect(() => { if (video.current) video.current.volume = props.volume; }, [props.volume, url]);

  return <video ref={video} className="file-player" aria-label={props.title} src={url || undefined} playsInline preload="metadata"
    onLoadedMetadata={() => sync(true)} onCanPlay={() => sync()}
    onEnded={(event) => latest.current.onEnded(event.currentTarget.duration)}
    onError={() => { if (url) latest.current.onError("Le fichier est indisponible ou son encodage ne peut pas être lu par ce navigateur."); }}/>;
});
