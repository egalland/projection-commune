"use client";

import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { mediaPath } from "@/lib/film-format";
import { positionAt, type Clip, type Playback } from "@/lib/projection";
import type { PlayerHandle, PlayerReading } from "./player";
import { mediaRequest } from "./file-upload";
import { companionPost, connectDirect } from "./direct-connection";
import { startDirectBuffer } from "./direct-buffer";
import { readDirectCaptions, replaceCaptionCues } from "./direct-captions";

type Props = {
  code: string; id: string; title: string; playback: Playback; offset: number; volume: number;
  directClip?: Clip;
  localKey?: string | null;
  audioTrack?: number;
  subtitleTrack?: number;
  cinema?: boolean;
  cinemaCaptions?: HTMLDivElement | null;
  browserSound?: boolean;
  getToken(): string;
  onReading(value: PlayerReading): void;
  onEnded(duration: number): void;
  onBlocked(blocked: boolean): void;
  onError(message: string): void;
  onVlcError?(message: string): void;
  onVlcHost?(host: boolean): void;
};

export const FilePlayer = forwardRef<PlayerHandle, Props>(function FilePlayer(props, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const latest = useRef(props);
  const [url, setUrl] = useState("");
  const [vlcHost, setVlcHost] = useState(false);
  const [directLink, setDirectLink] = useState<ReturnType<typeof connectDirect> | null>(null);
  const textTrack = useRef<TextTrack | null>(null);
  const activeText = useRef(false);
  const cachedCaptions = useMemo(() => new Map<number, Promise<ReturnType<typeof readDirectCaptions>>>(), [directLink]);
  const refreshVlc = useRef<(() => Promise<void>) | null>(null);
  const applied = useRef<number | null>(null);
  const attemptedPlay = useRef<number | null>(null);
  const localCommandUntil = useRef(0);
  const lastSeek = useRef(0);
  const manualTarget = useRef<number | null>(null);
  latest.current = props;
  const bitmap = props.subtitleTrack !== undefined && props.directClip?.direct?.bitmapSubtitles?.includes(props.subtitleTrack)
    ? props.subtitleTrack : undefined;

  function displayCaptions(owner = latest.current.cinemaCaptions) {
    const track = textTrack.current;
    if (!track || !activeText.current) {
      owner?.replaceChildren();
      return;
    }
    track.mode = latest.current.cinema ? "hidden" : "showing";
    if (!owner || !latest.current.cinema) return;
    const lines = Array.from(track.activeCues ?? [], (cue) => {
      const line = document.createElement("div");
      const content = document.createElement("span");
      content.appendChild((cue as VTTCue).getCueAsHTML());
      line.appendChild(content);
      return line;
    });
    owner.replaceChildren(...lines);
  }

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
      if (changed) { localCommandUntil.current = 0; manualTarget.current = null; }
      const target = Math.max(0, Math.min(node.duration, positionAt(playback, now + offset)));
      const tolerance = playback.playing ? (latest.current.directClip ? 0.55 : 0.85) : 0.15;
      if (!node.seeking && (changed || force || node.readyState >= 2 || !playback.playing) &&
          (target < node.duration || !playback.playing) &&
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
    activateSound() {
      const node = video.current;
      if (!node) return;
      node.muted = false;
      if (latest.current.playback.playing) play(node, latest.current.playback.changed);
    },
    command(input) {
      const node = video.current;
      if (!node || !Number.isFinite(node.duration)) return;
      const { playback, onBlocked } = latest.current;
      localCommandUntil.current = Date.now() + 1800;
      if (input?.position !== undefined) {
        manualTarget.current = input.position;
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
    const timer = window.setInterval(sync, 300);
    const clip = props.directClip;
    const localKey = props.localKey ?? null;
    const direct = clip?.direct;
    if (!clip || !direct) {
      mediaRequest<{ url: string }>(mediaPath(props.code, props.id), props.getToken(), {
        body: { action: "access" }, signal: controller.signal,
      }).then(({ url }) => setUrl(url)).catch((error: unknown) => {
        if (!controller.signal.aborted) latest.current.onError(error instanceof Error ? error.message : "Impossible d’ouvrir le fichier.");
      });
      return () => { controller.abort(); window.clearInterval(timer); };
    }
    if (typeof MediaSource === "undefined") {
      latest.current.onError("Le partage VLC direct utilise un navigateur compatible avec Media Source.");
      window.clearInterval(timer);
      return;
    }
    const link = connectDirect(props.code, clip, props.getToken(), localKey, (message) => latest.current.onError(message));
    setDirectLink(link);
    let activeVlc = false;
    let updatingVlc = false;
    let reportedVlc = false;
    async function updateVlc() {
      if (!activeVlc || !localKey || updatingVlc) return;
      updatingVlc = true;
      const { playback, audioTrack, subtitleTrack, offset, browserSound } = latest.current;
      try {
        await companionPost("/vlc", localKey, {
          id: clip!.id, position: Math.min(direct!.duration, Math.max(0, positionAt(playback, Date.now() + offset))),
          playing: playback.playing, rate: playback.rate, revision: playback.changed,
          audio: audioTrack, subtitle: subtitleTrack, browserSound,
        }, controller.signal);
        reportedVlc = false;
      } catch (error) {
        if (!controller.signal.aborted && !reportedVlc) {
          latest.current.onVlcError?.(error instanceof Error ? error.message : "VLC ne répond pas.");
          reportedVlc = true;
        }
      } finally { updatingVlc = false; }
    }
    refreshVlc.current = updateVlc;
    void link.ready.then(({ host }) => {
      if (controller.signal.aborted) return;
      activeVlc = host;
      setVlcHost(host);
      latest.current.onVlcHost?.(host);
      if (host) void updateVlc();
    }).catch(() => {});
    const vlcTimer = window.setInterval(updateVlc, 600);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.clearInterval(vlcTimer);
      refreshVlc.current = null;
      setDirectLink((current) => current === link ? null : current);
      link.close();
      if (activeVlc && localKey) void companionPost("/stop", localKey, { id: clip.id }).catch(() => {});
    };
  }, [props.code, props.id, props.getToken, props.directClip?.key, props.localKey]);

  useEffect(() => {
    const direct = props.directClip?.direct;
    if (!direct || !directLink) return;
    const source = new MediaSource();
    const objectUrl = URL.createObjectURL(source);
    applied.current = null;
    attemptedPlay.current = null;
    const roomPosition = () => {
      const { playback, offset } = latest.current;
      return manualTarget.current !== null && Date.now() < localCommandUntil.current
        ? manualTarget.current
        : positionAt(playback, Date.now() + offset);
    };
    const closeBuffer = startDirectBuffer(source, direct.duration, direct.audio, direct.quality,
      (number) => directLink.segment(number, props.audioTrack, bitmap), roomPosition, (message) => latest.current.onError(message));
    setUrl(objectUrl);
    return () => { closeBuffer(); URL.revokeObjectURL(objectUrl); };
  }, [directLink, props.directClip?.key, props.audioTrack, bitmap]);

  useLayoutEffect(() => {
    if (textTrack.current) textTrack.current.mode = "disabled";
    activeText.current = false;
    latest.current.cinemaCaptions?.replaceChildren();
    const selected = props.subtitleTrack;
    if (!directLink || selected === undefined || selected < 0 || bitmap !== undefined) return;
    let active = true;
    if (!cachedCaptions.has(selected)) {
      cachedCaptions.set(selected, directLink.subtitle(selected).then(readDirectCaptions).catch((error: unknown) => {
        cachedCaptions.delete(selected);
        throw error;
      }));
    }
    void cachedCaptions.get(selected)?.then((captions) => {
      const node = video.current;
      if (!active || !node) return;
      const target = textTrack.current ?? node.addTextTrack("subtitles", "Sous-titres du salon", "und");
      textTrack.current = target;
      target.oncuechange = () => displayCaptions();
      replaceCaptionCues(target, captions);
      activeText.current = true;
      displayCaptions();
    }).catch((error: unknown) => {
      if (active) latest.current.onVlcError?.(error instanceof Error ? error.message : "Sous-titre indisponible.");
    });
    return () => { active = false; };
  }, [directLink, props.subtitleTrack, bitmap, cachedCaptions]);

  useLayoutEffect(() => {
    const owner = props.cinemaCaptions;
    displayCaptions(owner);
    return () => owner?.replaceChildren();
  }, [props.cinema, props.cinemaCaptions]);

  useEffect(() => { void refreshVlc.current?.(); }, [props.playback.changed, props.audioTrack, props.subtitleTrack, props.browserSound]);

  useEffect(() => { sync(); }, [props.playback.changed]);
  useEffect(() => { if (video.current) video.current.volume = props.volume; }, [props.volume, url]);

  return <video ref={video} className="file-player" aria-label={props.title} src={url || undefined} playsInline preload="metadata"
    muted={vlcHost && !props.browserSound}
    onLoadedMetadata={() => {
      displayCaptions();
      sync(true);
    }} onCanPlay={() => sync()}
    onEnded={(event) => {
      if (url && event.currentTarget.currentSrc === new URL(url, location.href).href && event.currentTarget.ended) {
        latest.current.onEnded(event.currentTarget.duration);
      }
    }}
    onError={(event) => {
      if (url && event.currentTarget.currentSrc === new URL(url, location.href).href && event.currentTarget.error) {
        latest.current.onError("Le fichier est indisponible ou son encodage ne peut pas être lu par ce navigateur.");
      }
    }}/>;
});
