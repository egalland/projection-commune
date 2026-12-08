"use client";

import { useCallback, useLayoutEffect, useRef, type CSSProperties } from "react";

export function BoardVideoCaption({ text }: { text: string }) {
  const caption = useRef<HTMLDivElement>(null);
  const length = Array.from(text.trim().replace(/\s+/gu, " ")).length;
  const fontSize = 184 / Math.max(14, Math.sqrt(length * 20));

  const place = useCallback(() => {
    const element = caption.current;
    const board = element?.closest<HTMLElement>(".room-board");
    if (!element || !board) return;
    element.removeAttribute("data-inset");
    const bounds = element.getBoundingClientRect();
    const area = board.getBoundingClientRect();
    element.style.setProperty("--caption-height", `${element.offsetHeight}px`);
    element.toggleAttribute("data-inset", bounds.left < area.left || bounds.right > area.right
      || bounds.top < area.top || bounds.bottom > area.bottom);
  }, []);

  useLayoutEffect(place);
  useLayoutEffect(() => {
    const element = caption.current;
    const board = element?.closest<HTMLElement>(".room-board");
    if (!element || !board) return;
    const observer = new ResizeObserver(place);
    observer.observe(element);
    observer.observe(board);
    return () => observer.disconnect();
  }, [place]);

  return <div ref={caption} className="room-board-video-caption" style={{ "--caption-size": `${fontSize}cqw` } as CSSProperties}>
    <span>{text}</span>
  </div>;
}
