"use client";

import { Grip, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode, type RefObject } from "react";

type Point = { x: number; y: number };
const clamp = (value: number) => Math.max(0, Math.min(1, value));

export function useCinema({ dialogOpen }: { dialogOpen: boolean }) {
  const surface = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"native" | "window" | null>(null);

  useEffect(() => {
    function fullscreenChanged() {
      if (document.fullscreenElement === surface.current && surface.current) setMode("native");
      else setMode((current) => current === "native" ? null : current);
    }
    document.addEventListener("fullscreenchange", fullscreenChanged);
    return () => document.removeEventListener("fullscreenchange", fullscreenChanged);
  }, []);

  useEffect(() => {
    if (mode !== "window") return;
    function keydown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && !dialogOpen && !surface.current?.hasAttribute("data-effects-loaded")) {
        setMode(null);
      }
    }
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  }, [mode, dialogOpen]);

  async function toggle() {
    const root = surface.current;
    if (!root) return;
    if (document.fullscreenElement === root) {
      await document.exitFullscreen().catch(() => {});
    } else if (mode === "window") {
      setMode(null);
    } else {
      try {
        if (!root.requestFullscreen) throw new Error();
        await root.requestFullscreen();
        setMode("native");
      } catch {
        setMode("window");
      }
    }
  }

  return { surface, active: mode !== null, toggle };
}

export function useCinemaDock(surface: RefObject<HTMLDivElement | null>, active: boolean, hidden: boolean) {
  const dock = useRef<HTMLDivElement>(null);
  const [awake, setAwake] = useState(false);

  useLayoutEffect(() => {
    const root = surface.current;
    const bar = dock.current;
    if (!active || !root || !bar) return;
    const measure = () => root.style.setProperty("--cinema-dock-height", bar.offsetHeight + "px");
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--cinema-dock-height");
    };
  }, [active, surface]);

  useEffect(() => {
    const root = surface.current;
    const bar = dock.current;
    if (!hidden || !root || !bar) {
      setAwake(false);
      return;
    }

    function nearBottom(event: globalThis.PointerEvent) {
      if (!root || !bar) return;
      const target = event.target;
      if (target instanceof Element && target.closest(".playback-dock, .effect-menu")) return;
      const bottom = root.getBoundingClientRect().bottom;
      const zone = bar.dataset.dockAwake ? bar.offsetHeight + 36 : 52;
      setAwake(event.clientY >= bottom - zone);
    }

    function leave() { setAwake(false); }

    root.addEventListener("pointermove", nearBottom);
    root.addEventListener("pointerdown", nearBottom);
    root.addEventListener("pointerleave", leave);
    return () => {
      root.removeEventListener("pointermove", nearBottom);
      root.removeEventListener("pointerdown", nearBottom);
      root.removeEventListener("pointerleave", leave);
    };
  }, [hidden, surface]);

  return { dock, awake: hidden && awake };
}

export function CinemaPanel({ name, title, icon, actions, active, open, onClose, children }: {
  name: "chat" | "queue"; title: string; icon: ReactNode; actions: ReactNode; active: boolean; open: boolean;
  onClose(): void; children: ReactNode;
}) {
  const card = useRef<HTMLElement>(null);
  const drag = useRef<{ pointer: number; offset: Point } | null>(null);
  const initial = name === "chat" ? { x: 0.02, y: 0.2 } : { x: 0.98, y: 0.2 };
  const [position, setPosition] = useState<Point>(initial);
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("projection-cinema-" + name) || "null");
      if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) setPosition({ x: clamp(saved.x), y: clamp(saved.y) });
    } catch { /* The panel remains at its default position. */ }
  }, [name]);

  useLayoutEffect(() => {
    if (active) window.dispatchEvent(new Event("projection-layout"));
  }, [position, active, open]);

  function remember(next: Point) {
    try { localStorage.setItem("projection-cinema-" + name, JSON.stringify(next)); }
    catch { /* The movement remains available for this session. */ }
  }

  function grip(event: PointerEvent<HTMLButtonElement>) {
    const element = card.current;
    if (!active || !element || event.button !== 0 || !event.isPrimary) return;
    const area = element.getBoundingClientRect();
    drag.current = { pointer: event.pointerId, offset: { x: event.clientX - area.left, y: event.clientY - area.top } };
    event.currentTarget.setPointerCapture(event.pointerId);
    setMoving(true);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    const element = card.current;
    const bounds = element?.parentElement?.getBoundingClientRect();
    if (!current || current.pointer !== event.pointerId || !element || !bounds) return;
    const next = {
      x: clamp((event.clientX - current.offset.x - bounds.left) / Math.max(1, bounds.width - element.offsetWidth)),
      y: clamp((event.clientY - current.offset.y - bounds.top) / Math.max(1, bounds.height - element.offsetHeight)),
    };
    setPosition(next);
  }

  function release(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    setMoving(false);
    remember(position);
  }

  const heading = name === "chat" ? "discussion-heading" : "playlist-heading";
  return <section ref={card} className={"panel-card " + (name === "chat" ? "chat-card" : "playlist-card")}
    id={"cinema-" + name} aria-labelledby={heading} data-signal-zone={name}
    data-panel-closed={active && !open || undefined} data-dragging={moving || undefined}
    style={active ? { "--panel-x": position.x * 100 + "%", "--panel-y": position.y * 100 + "%" } as CSSProperties : undefined}>
    <header className="rail-heading">
      <div>
        {active && <button className="icon-btn panel-grip" type="button" aria-label={"Déplacer " + title.toLowerCase()}
          title="Déplacer le panneau · flèches au clavier"
          onPointerDown={grip} onPointerMove={move} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
          onKeyDown={(event) => {
            const delta: Record<string, Point> = { ArrowLeft: { x: -.04, y: 0 }, ArrowRight: { x: .04, y: 0 },
              ArrowUp: { x: 0, y: -.04 }, ArrowDown: { x: 0, y: .04 } };
            const direction = delta[event.key];
            if (!direction) return;
            event.preventDefault();
            const next = { x: clamp(position.x + direction.x), y: clamp(position.y + direction.y) };
            setPosition(next);
            remember(next);
          }}><Grip size={17}/></button>}
        {icon}<h2 id={heading}>{title}</h2>
      </div>
      <div className="panel-heading-actions">
        {actions}
        {active && <button type="button" className="icon-btn panel-close" aria-label={"Masquer " + title.toLowerCase()} onClick={onClose}><X size={16}/></button>}
      </div>
    </header>
    {children}
  </section>;
}
