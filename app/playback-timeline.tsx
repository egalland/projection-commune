"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { timecode } from "@/lib/projection";
import type { YoutubeChapter } from "@/lib/youtube-chapters";

const holdDelay = 300;
const thumbRadius = 7;

type Gesture = {
  pointer: number;
  left: number;
  width: number;
  duration: number;
  x: number;
  value: number;
  anchor?: { x: number; value: number };
};

function clampPosition(position: number, duration: number) {
  return Math.max(0, Math.min(duration, position));
}

function fineSpeed(gesture: Gesture) {
  return Math.min(gesture.duration / gesture.width * 0.16, 0.25);
}

function gesturePosition(gesture: Gesture, x: number) {
  const position = gesture.anchor
    ? gesture.anchor.value + (x - gesture.anchor.x) * fineSpeed(gesture)
    : (x - gesture.left) * gesture.duration / gesture.width;
  return clampPosition(Math.round(position * 10) / 10, gesture.duration);
}

function preciseTime(position: number) {
  const tenths = Math.round(position * 10);
  return `${timecode(Math.floor(tenths / 10))},${tenths % 10}`;
}

function SeekRuler({ position, duration, span }: { position: number; duration: number; span: number }) {
  const start = position - span / 2;
  const end = position + span / 2;
  const targetStep = span / 4;
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  const majorStep = ([1, 2, 5, 10].find((factor) => factor * magnitude >= targetStep) ?? 10) * magnitude;
  const minorStep = majorStep / 5;
  const first = Math.ceil(Math.max(0, start) / minorStep);
  const last = Math.floor(Math.min(duration, end) / minorStep);

  return (
    <div className="seek-ruler" aria-hidden="true">
      <div className="seek-ruler-heading"><span>Réglage fin</span><strong>{preciseTime(position)}</strong></div>
      <div className="seek-ruler-scale">
        {Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => {
          const division = first + index;
          const seconds = division * minorStep;
          const major = division % 5 === 0;
          const left = (seconds - start) / span * 100;
          return <span key={division} className="seek-tick" data-major={major || undefined}
            style={{ left: `${left}%` }}>
            {major && left > 8 && left < 92 && <small>{majorStep < 1 ? preciseTime(seconds) : timecode(Math.round(seconds))}</small>}
          </span>;
        })}
        <span className="seek-ruler-cursor"/>
      </div>
    </div>
  );
}

export function PlaybackTimeline({ clock, duration, disabled, chapters, onSeek }: {
  clock: number;
  duration: number;
  disabled: boolean;
  chapters?: readonly YoutubeChapter[];
  onSeek: (position: number) => void;
}) {
  const [preview, setPreview] = useState<number | null>(null);
  const [fineSpan, setFineSpan] = useState<number | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const inputPreview = useRef<number | null>(null);
  const holdTimer = useRef(0);
  const keyboardTimer = useRef(0);
  const shown = clampPosition(preview ?? clock, duration);
  const visibleChapters = chapters?.filter((chapter) => chapter.start < duration);
  const activeChapter = visibleChapters?.findLast((chapter) => chapter.start <= shown);

  function cancel() {
    window.clearTimeout(holdTimer.current);
    window.clearTimeout(keyboardTimer.current);
    gesture.current = null;
    inputPreview.current = null;
    setPreview(null);
    setFineSpan(null);
  }

  useEffect(() => {
    if (disabled) cancel();
    return () => {
      window.clearTimeout(holdTimer.current);
      window.clearTimeout(keyboardTimer.current);
    };
  }, [disabled]);

  function commit(value: number) {
    cancel();
    onSeek(clampPosition(value, duration));
  }

  function start(event: PointerEvent<HTMLInputElement>) {
    if (disabled || !event.isPrimary || event.button !== 0 || gesture.current) return;
    event.preventDefault();
    if (event.currentTarget.closest("[data-effects-loaded]")) return;
    window.clearTimeout(keyboardTimer.current);
    inputPreview.current = null;
    const input = event.currentTarget;
    const area = input.getBoundingClientRect();
    const current: Gesture = {
      pointer: event.pointerId,
      left: area.left + thumbRadius,
      width: Math.max(1, area.width - 2 * thumbRadius),
      duration,
      x: event.clientX,
      value: 0,
    };
    current.value = gesturePosition(current, current.x);
    gesture.current = current;
    setPreview(current.value);
    input.focus({ preventScroll: true });
    input.setPointerCapture(event.pointerId);
    holdTimer.current = window.setTimeout(() => {
      if (gesture.current !== current) return;
      current.anchor = { x: current.x, value: current.value };
      setFineSpan(Math.max(0.5, fineSpeed(current) * current.width));
    }, holdDelay);
  }

  function move(event: PointerEvent<HTMLInputElement>) {
    const current = gesture.current;
    if (current?.pointer !== event.pointerId) return;
    current.x = event.clientX;
    current.value = gesturePosition(current, current.x);
    setPreview(current.value);
  }

  return (
    <div className="timeline" data-fine={fineSpan !== null || undefined} data-chapters={Boolean(activeChapter) || undefined}
      style={{ "--progress": `${duration ? shown / duration * 100 : 0}%` } as CSSProperties}>
      <span>{timecode(shown)}</span>
      <div className="timeline-track">
        {fineSpan !== null ? <SeekRuler position={shown} duration={duration} span={fineSpan}/>
          : preview !== null && <span className="seek-preview" aria-hidden="true">{preciseTime(shown)}</span>}
        <input aria-label="Position de lecture" aria-description="Maintiens la barre pour activer le réglage fin."
          aria-valuetext={preciseTime(shown)} type="range" min="0" max={duration || 1} step=".1" value={shown}
          disabled={disabled} title="Maintiens pour régler la position avec précision"
          onPointerDown={start} onPointerMove={move}
          onPointerUp={(event) => {
            const current = gesture.current;
            if (current?.pointer === event.pointerId) commit(gesturePosition(current, event.clientX));
          }}
          onPointerCancel={(event) => { if (gesture.current?.pointer === event.pointerId) cancel(); }}
          onLostPointerCapture={(event) => { if (gesture.current?.pointer === event.pointerId) cancel(); }}
          onContextMenu={(event) => { if (gesture.current) { event.preventDefault(); event.stopPropagation(); } }}
          onChange={(event) => {
            if (gesture.current || event.currentTarget.closest("[data-effects-loaded]")) return;
            const value = Number(event.currentTarget.value);
            inputPreview.current = value;
            setPreview(value);
            window.clearTimeout(keyboardTimer.current);
            keyboardTimer.current = window.setTimeout(() => commit(value), 180);
          }}
          onBlur={() => { if (inputPreview.current !== null) commit(inputPreview.current); }}/>
        {activeChapter && <div className="timeline-chapters" data-deposit-control>
          <div className="chapter-rail" role="group" aria-label="Chapitres YouTube" style={{ insetInline: thumbRadius }}>
            {visibleChapters?.map((chapter, index) => {
              const label = `Aller au chapitre ${chapter.title} (${timecode(chapter.start)})`;
              const previous = visibleChapters[index - 1]?.start ?? -duration;
              const next = visibleChapters[index + 1]?.start ?? duration * 2;
              const gap = Math.min(chapter.start - previous, next - chapter.start);
              return <button key={chapter.start} className="chapter-mark" type="button" aria-label={label} title={label}
                aria-current={chapter === activeChapter ? "true" : undefined} disabled={disabled}
                style={{ left: `${chapter.start / duration * 100}%`, width: `min(10px, ${gap / duration * 100}%)` }}
                onClick={() => commit(chapter.start)}/>;
            })}
          </div>
          <select className="chapter-select" aria-label={`Chapitres YouTube : ${activeChapter.title}`} title={activeChapter.title}
            value={activeChapter.start} disabled={disabled} onChange={(event) => commit(Number(event.target.value))}>
            {visibleChapters?.map((chapter) => <option key={chapter.start} value={chapter.start}>
              {timecode(chapter.start)} · {chapter.title}
            </option>)}
          </select>
        </div>}
      </div>
      <span>{timecode(duration)}</span>
    </div>
  );
}
