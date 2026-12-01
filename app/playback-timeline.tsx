"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { timecode } from "@/lib/projection";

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

function gesturePosition(gesture: Gesture, x: number) {
  const normalSpeed = gesture.duration / gesture.width;
  const position = gesture.anchor
    ? gesture.anchor.value + (x - gesture.anchor.x) * Math.min(normalSpeed * 0.16, 0.25)
    : (x - gesture.left) * normalSpeed;
  return clampPosition(Math.round(position * 10) / 10, gesture.duration);
}

function preciseTime(position: number) {
  const tenths = Math.round(position * 10);
  return `${timecode(Math.floor(tenths / 10))},${tenths % 10}`;
}

export function PlaybackTimeline({ clock, duration, disabled, onSeek }: {
  clock: number;
  duration: number;
  disabled: boolean;
  onSeek: (position: number) => void;
}) {
  const [preview, setPreview] = useState<number | null>(null);
  const [fine, setFine] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const inputPreview = useRef<number | null>(null);
  const holdTimer = useRef(0);
  const keyboardTimer = useRef(0);
  const shown = clampPosition(preview ?? clock, duration);

  function cancel() {
    window.clearTimeout(holdTimer.current);
    window.clearTimeout(keyboardTimer.current);
    gesture.current = null;
    inputPreview.current = null;
    setPreview(null);
    setFine(false);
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
      setFine(true);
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
    <div className="timeline" data-fine={fine || undefined}
      style={{ "--progress": `${duration ? shown / duration * 100 : 0}%` } as CSSProperties}>
      <span>{timecode(shown)}</span>
      <div className="timeline-track">
        {preview !== null && <span className="seek-preview" aria-hidden="true">
          {fine && <b>Réglage fin</b>} {preciseTime(shown)}
        </span>}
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
      </div>
      <span>{timecode(duration)}</span>
    </div>
  );
}
