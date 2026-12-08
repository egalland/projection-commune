"use client";

import { useLayoutEffect, useRef, type CSSProperties } from "react";
import type { BoardBox } from "@/lib/room-board";

export function BoardVideoCaption({ text, box, angle, viewportAspect }: {
  text: string;
  box: BoardBox;
  angle: number;
  viewportAspect: number;
}) {
  const caption = useRef<HTMLDivElement>(null);
  const radians = angle * Math.PI / 180;
  const cosine = Math.abs(Math.cos(radians));
  const sine = Math.abs(Math.sin(radians));
  const width = box.w * cosine + box.h * sine / viewportAspect;
  const height = box.h * cosine + box.w * sine * viewportAspect;
  const center = box.x + box.w / 2;
  const bottom = box.y + (box.h + height) / 2;
  const length = Array.from(text.trim().replace(/\s+/gu, " ")).length;
  const fontSize = 184 / Math.max(14, Math.sqrt(length * 20));

  useLayoutEffect(() => {
    const element = caption.current;
    if (!element) return;
    const measure = () => element.style.setProperty("--caption-height", `${element.offsetHeight}px`);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);

  return <div ref={caption} className="room-board-video-caption" style={{
    "--caption-center": `${center / 10}%`,
    "--caption-bottom": `${bottom / 10}%`,
    "--caption-width": `clamp(min(144px, calc(100% - 12px)), ${width / 10}%, calc(100% - 12px))`,
    "--caption-size": `${fontSize}cqw`,
  } as CSSProperties}>
    <span>{text}</span>
  </div>;
}
