"use client";

import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { boardScale, type BoardBox } from "@/lib/room-board";

export function BoardVideoCaption({ text, box: { x, y, w, h }, angle }: {
  text: string;
  box: BoardBox;
  angle: number;
}) {
  const caption = useRef<HTMLDivElement>(null);
  const length = Array.from(text.trim().replace(/\s+/gu, " ")).length;
  const fontSize = 184 / Math.max(14, Math.sqrt(length * 20));

  useLayoutEffect(() => {
    const element = caption.current;
    const board = element?.closest<HTMLElement>(".room-board");
    if (!element || !board) return;
    const radians = angle * Math.PI / 180;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);
    const gap = 4;
    const measure = () => {
      const { clientWidth: boardWidth, clientHeight: boardHeight } = board;
      const { offsetWidth: captionWidth, offsetHeight: captionHeight } = element;
      const offset = h / boardScale * boardHeight / 2 + gap + captionHeight / 2;
      const centerX = (x + w / 2) / boardScale * boardWidth - sine * offset;
      const centerY = (y + h / 2) / boardScale * boardHeight + cosine * offset;
      const halfWidth = (Math.abs(cosine) * captionWidth + Math.abs(sine) * captionHeight) / 2;
      const halfHeight = (Math.abs(cosine) * captionHeight + Math.abs(sine) * captionWidth) / 2;
      const inset = centerX < halfWidth || centerX + halfWidth > boardWidth
        || centerY < halfHeight || centerY + halfHeight > boardHeight;
      element.style.setProperty("--caption-height", `${captionHeight}px`);
      element.toggleAttribute("data-inset", inset);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(board);
    measure();
    return () => observer.disconnect();
  }, [x, y, w, h, angle]);

  return <div ref={caption} className="room-board-video-caption" style={{ "--caption-size": `${fontSize}cqw` } as CSSProperties}>
    <span>{text}</span>
  </div>;
}
