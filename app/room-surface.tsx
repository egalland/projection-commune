"use client";

import { MousePointer2, Sparkles } from "lucide-react";
import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useState,
  type MouseEvent, type PointerEvent, type ReactNode, type RefObject,
} from "react";
import { effectLifetime, readPoint, roomEffects, type EffectKind, type RoomCursor, type RoomEffect,
  type RoomSignals, type SignalPoint, type SignalZone } from "@/lib/room-signals";

const sampleInterval = 100;
const cursorFeedInterval = 160;
const effectFeedInterval = 480;
const preferenceKey = "projection-room-preferences";
const defaultPrefs = { share: false, cursors: true, effects: true };
type Prefs = typeof defaultPrefs;
type EffectOnScreen = RoomEffect & { expires: number; age: number };
type Menu = { point: SignalPoint; left: number; top: number };
const preferenceContext = createContext<{
  prefs: Prefs;
  setPreference(name: keyof Prefs, value: boolean): void;
  openEffects(event: MouseEvent<HTMLButtonElement>): void;
} | null>(null);

export function RoomSignalSettings() {
  const value = useContext(preferenceContext);
  if (!value) return null;
  const { prefs, setPreference } = value;
  return <section className="settings-card signal-settings">
    <div className="signal-settings-title"><div className="settings-icon"><MousePointer2 size={19}/></div><b>Curseurs et effets</b></div>
    <label><span>Partager mon curseur</span><input type="checkbox" role="switch" checked={prefs.share} onChange={(event) => setPreference("share", event.target.checked)}/></label>
    <label><span>Voir les curseurs des autres</span><input type="checkbox" role="switch" checked={prefs.cursors} onChange={(event) => setPreference("cursors", event.target.checked)}/></label>
    <label><span>Voir les effets</span><input type="checkbox" role="switch" checked={prefs.effects} onChange={(event) => setPreference("effects", event.target.checked)}/></label>
  </section>;
}

export function RoomEffectButton() {
  const value = useContext(preferenceContext);
  return value && <button className="button secondary room-effect-button" type="button" aria-haspopup="dialog" onClick={value.openEffects}><Sparkles size={17}/> Effets</button>;
}

function zoneAt(element: EventTarget | null) {
  return element instanceof Element ? element.closest<HTMLElement>("[data-signal-zone]") : null;
}

function relativePoint(zone: HTMLElement, clientX: number, clientY: number) {
  const area = zone.getBoundingClientRect();
  if (!area.width || !area.height) return null;
  return readPoint({ zone: zone.dataset.signalZone, x: (clientX - area.left) / area.width, y: (clientY - area.top) / area.height });
}

function markerPosition(root: HTMLElement, point: SignalPoint) {
  const element = root.querySelector(`[data-signal-zone="${point.zone}"]`);
  if (!element) return null;
  const container = root.getBoundingClientRect();
  const zone = element.getBoundingClientRect();
  if (!zone.width || !zone.height) return null;
  return { x: zone.left - container.left + zone.width * point.x, y: zone.top - container.top + zone.height * point.y };
}

function Marker({ root, point, children, className }: {
  root: RefObject<HTMLElement | null>;
  point: SignalPoint;
  children: ReactNode;
  className: string;
}) {
  const marker = useRef<HTMLSpanElement>(null);
  const last = useRef<{ zone: SignalZone; x: number; y: number } | null>(null);
  const latest = useRef(point);
  latest.current = point;

  function position(animate: boolean) {
    const boundary = root.current;
    const element = marker.current;
    if (!boundary || !element) return;
    const point = latest.current;
    const current = markerPosition(boundary, point);
    if (!current) {
      element.hidden = true;
      return;
    }
    element.hidden = false;
    if (last.current?.x === current.x && last.current?.y === current.y && last.current?.zone === point.zone) return;
    element.dataset.animate = String(animate && last.current?.zone === point.zone);
    element.style.transform = `translate3d(${current.x}px, ${current.y}px, 0)`;
    last.current = { ...current, zone: point.zone };
  }

  useLayoutEffect(() => position(true), [root, point.zone, point.x, point.y]);
  useLayoutEffect(() => {
    const boundary = root.current;
    if (!boundary) return;
    const observer = new ResizeObserver(() => position(false));
    observer.observe(boundary);
    const target = boundary.querySelector(`[data-signal-zone="${point.zone}"]`);
    if (target) observer.observe(target);
    return () => observer.disconnect();
  }, [root, point.zone]);

  return <span ref={marker} className={className}>{children}</span>;
}

function VisualEffect({ effect }: { effect: EffectOnScreen }) {
  const { icon } = roomEffects[effect.kind];
  return <span className={`visual-effect effect-${effect.kind}`} data-effect-kind={effect.kind}>
    {Array.from({ length: 10 }, (_, index) => {
      const angle = index * Math.PI / 5;
      const length = 28 + (index % 4) * 13;
      return <i key={index} style={{
        "--dx": `${Math.cos(angle) * length}px`, "--dy": `${Math.sin(angle) * length}px`,
        "--hue": (index * 47 + 25) % 360, animationDelay: `${(index % 3) * 26 - effect.age}ms`,
      } as React.CSSProperties}>{icon}</i>;
    })}
  </span>;
}

export function RoomSurface({ code, modalOpen, getToken, children, onError }: {
  code?: string;
  modalOpen: boolean;
  getToken(): string;
  children: ReactNode;
  onError(message: string): void;
}) {
  const main = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(defaultPrefs);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [cursors, setCursors] = useState<RoomCursor[]>([]);
  const [effects, setEffects] = useState<EffectOnScreen[]>([]);
  const pointer = useRef<SignalPoint | null>(null);
  const dirty = useRef(false);
  const sharing = useRef(false);
  const masking = useRef(false);
  const sequence = useRef(0);

  function nextSequence() {
    if (!sequence.current) {
      const previous = Number(sessionStorage.getItem("projection-cursor-sequence")) || 0;
      sequence.current = Math.max(Date.now() * 1000, previous + 1000000);
      sessionStorage.setItem("projection-cursor-sequence", String(sequence.current));
    }
    return ++sequence.current;
  }

  function post(input: Record<string, unknown>, keepalive = false) {
    return fetch(`/api/rooms/${code}/signals`, {
      method: "POST",
      headers: { "X-Projection-Session": getToken(), "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(2400),
      keepalive,
    });
  }

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(preferenceKey) || "{}");
      setPrefs({
        share: saved.share === true,
        cursors: typeof saved.cursors === "boolean" ? saved.cursors : localStorage.getItem("projection-cursors") !== "off",
        effects: saved.effects !== false,
      });
    } catch { setPrefs(defaultPrefs); }
    setPrefsLoaded(true);
  }, []);

  function setPreference(name: keyof Prefs, value: boolean) {
    const next = { ...prefs, [name]: value };
    setPrefs(next);
    localStorage.setItem(preferenceKey, JSON.stringify(next));
    if (name === "share" && !value) {
      sharing.current = false;
      pointer.current = null;
      dirty.current = false;
    }
  }

  useEffect(() => {
    if (!code || !prefsLoaded || !prefs.share) return;
    let active = true;
    let retry = 0;
    function enable() {
      if (!active) return;
      post({ action: "sharing", enabled: true, seq: nextSequence() }, true).then((response) => {
        if (!response.ok) throw new Error();
        if (active) sharing.current = true;
      }).catch(() => {
        if (active) retry = window.setTimeout(enable, 1500);
      });
    }
    enable();
    return () => {
      active = false;
      window.clearTimeout(retry);
      sharing.current = false;
      pointer.current = null;
      dirty.current = false;
      void post({ action: "sharing", enabled: false, seq: nextSequence() }, true).catch(() => {});
    };
  }, [code, prefsLoaded, prefs.share]);

  function hidePointer() {
    const wasVisible = pointer.current !== null || dirty.current;
    pointer.current = null;
    dirty.current = false;
    if (wasVisible && sharing.current) void post({ action: "pointer", point: null, seq: nextSequence() }, true).catch(() => {});
  }

  useEffect(() => {
    masking.current = modalOpen;
    if (modalOpen) hidePointer();
  }, [modalOpen]);

  useEffect(() => {
    if (!code || !prefs.share) return;
    let waiting = false;
    let lastSent = 0;
    const timer = window.setInterval(() => {
      if (waiting || !sharing.current || document.hidden || !pointer.current || masking.current) return;
      if (!dirty.current && Date.now() - lastSent < 680) return;
      lastSent = Date.now();
      dirty.current = false;
      waiting = true;
      void post({ action: "pointer", point: pointer.current, seq: nextSequence() })
        .catch(() => { if (pointer.current && sharing.current) dirty.current = true; })
        .finally(() => { waiting = false; });
    }, sampleInterval);
    const visibility = () => { if (document.hidden) hidePointer(); };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", hidePointer);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", hidePointer);
    };
  }, [code, prefs.share]);

  function move(event: PointerEvent<HTMLElement>) {
    if (!sharing.current || event.pointerType !== "mouse" || masking.current) return;
    const zone = zoneAt(event.target);
    if (event.target instanceof HTMLIFrameElement || !zone || !event.currentTarget.contains(zone)) {
      hidePointer();
      return;
    }
    const next = relativePoint(zone, event.clientX, event.clientY);
    if (!next) {
      hidePointer();
      return;
    }
    pointer.current = next;
    dirty.current = true;
  }

  function receiveEffects(recent: RoomEffect[], asOf: number) {
    const now = Date.now();
    setEffects((previous) => {
      const live = previous.filter((entry) => entry.expires > now);
      const additions = recent.flatMap((entry) => {
        const age = Math.max(0, asOf - entry.at);
        if (age >= effectLifetime || live.some((saved) => saved.id === entry.id)) return [];
        return [{ ...entry, age, expires: now + effectLifetime - age }];
      });
      return live.length === previous.length && !additions.length ? previous : [...live, ...additions];
    });
  }

  useEffect(() => {
    if (!prefs.cursors) setCursors([]);
    if (!prefs.effects) setEffects([]);
    if (!code || !prefsLoaded || !(prefs.cursors || prefs.effects)) return;
    let active = true;
    let timer = 0;
    let request: AbortController | null = null;
    let lastReceived = Date.now();
    const query = new URLSearchParams({ c: prefs.cursors ? "1" : "0", e: prefs.effects ? "1" : "0" });
    async function tick() {
      if (!active || document.hidden || request) return;
      const now = performance.now();
      const controller = new AbortController();
      request = controller;
      try {
        const response = await fetch(`/api/rooms/${code}/signals?${query}`, {
          cache: "no-store",
          headers: { "X-Projection-Session": getToken() },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2000)]),
        });
        if (!active) return;
        if (!response.ok) throw new Error();
        const result: RoomSignals = await response.json();
        if (!active) return;
        lastReceived = Date.now();
        if (prefs.cursors) setCursors((previous) =>
          previous.length === result.cursors.length && previous.every((cursor, index) => {
            const next = result.cursors[index];
            return cursor.id === next.id && cursor.name === next.name && cursor.zone === next.zone && cursor.x === next.x && cursor.y === next.y;
          }) ? previous : result.cursors);
        if (prefs.effects) receiveEffects(result.effects, result.now);
      } catch {
        if (active && !document.hidden && Date.now() - lastReceived > 1700) setCursors([]);
      } finally {
        request = null;
        if (active && !document.hidden) timer = window.setTimeout(tick,
          Math.max(35, (prefs.cursors ? cursorFeedInterval : effectFeedInterval) - (performance.now() - now)));
      }
    }
    function onVisibility() {
      window.clearTimeout(timer);
      if (document.hidden) request?.abort();
      else void tick();
    }
    void tick();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      request?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [code, prefsLoaded, prefs.cursors, prefs.effects]);

  useEffect(() => {
    if (modalOpen) setMenu(null);
  }, [modalOpen]);

  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector("button")?.focus({ preventScroll: true });
    function closeOutside(event: globalThis.PointerEvent) {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) setMenu(null);
    }
    const closeOnResize = () => setMenu(null);
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("resize", closeOnResize);
    window.addEventListener("scroll", closeOnResize, true);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("resize", closeOnResize);
      window.removeEventListener("scroll", closeOnResize, true);
    };
  }, [menu]);

  function openAt(point: SignalPoint, x: number, y: number, trigger: HTMLElement | null) {
    opener.current = trigger;
    setMenu({ point, left: Math.max(8, Math.min(x, innerWidth - 188)), top: Math.max(8, Math.min(y, innerHeight - 187)) });
  }

  function contextualEffects(event: MouseEvent<HTMLElement>) {
    if (!code || modalOpen || !(event.target instanceof Element) || event.target.closest(
      "a, button, input, select, textarea, label, iframe, [role='button'], [contenteditable]:not([contenteditable='false'])",
    )) return;
    const zone = zoneAt(event.target);
    if (!zone || !event.currentTarget.contains(zone)) return;
    const point = relativePoint(zone, event.clientX, event.clientY);
    if (!point) return;
    event.preventDefault();
    openAt(point, event.clientX, event.clientY, document.activeElement instanceof HTMLElement ? document.activeElement : null);
  }

  function openEffects(event: MouseEvent<HTMLButtonElement>) {
    const area = event.currentTarget.getBoundingClientRect();
    openAt({ zone: "heading", x: 0.53, y: 0.72 }, area.left, area.bottom + 5, event.currentTarget);
  }

  function closeMenu() {
    setMenu(null);
    opener.current?.focus({ preventScroll: true });
  }

  async function sendEffect(kind: EffectKind) {
    const point = menu?.point;
    closeMenu();
    if (!point) return;
    try {
      const response = await post({ action: "effect", point, kind });
      if (!response.ok) throw new Error();
      const effect: RoomEffect = await response.json();
      if (prefs.effects) receiveEffects([effect], effect.at);
    } catch { onError("L’effet n’a pas pu être envoyé."); }
  }

  return <preferenceContext.Provider value={{ prefs, setPreference, openEffects }}>
    <main ref={main} className="shell room-surface" onPointerMove={move} onPointerLeave={hidePointer} onContextMenu={contextualEffects}>
      {children}
      {code && <div className="room-signal-layer" aria-hidden="true">
        {prefs.cursors && cursors.map((cursor) => <Marker root={main} point={cursor} key={cursor.id} className="room-cursor">
          <MousePointer2 size={19}/><b>{cursor.name}</b>
        </Marker>)}
        {prefs.effects && effects.map((effect) => <Marker root={main} point={effect} key={effect.id} className="room-effect-marker">
          <VisualEffect effect={effect}/>
        </Marker>)}
      </div>}
      {menu && <div ref={menuRef} role="dialog" aria-label="Choisir un effet" className="effect-menu"
        style={{ left: menu.left, top: menu.top }} onKeyDown={(event) => {
          if (event.key === "Escape") { event.stopPropagation(); closeMenu(); }
        }}>
        <b>Envoyer un effet</b>
        {(Object.keys(roomEffects) as EffectKind[]).map((kind) =>
          <button type="button" key={kind} onClick={() => void sendEffect(kind)}><span aria-hidden="true">{roomEffects[kind].icon}</span>{roomEffects[kind].label}</button>)}
      </div>}
    </main>
  </preferenceContext.Provider>;
}
