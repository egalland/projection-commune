"use client";

import { MousePointer2, Sparkles } from "lucide-react";
import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useState,
  type MouseEvent, type PointerEvent, type ReactNode, type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { effectLifetime, normalizePoint, popupPosition, readPoint, roomEffects, type EffectKind, type RoomCursor, type RoomEffect,
  type RoomSignals, type SignalPoint, type SignalZone } from "@/lib/room-signals";

const sampleInterval = 100;
const cursorFeedInterval = 145;
const stillRefreshInterval = 520;
const effectFeedInterval = 480;
const preferenceKey = "projection-room-preferences";
const defaultPrefs = { share: false, cursors: true, effects: true };
type Prefs = typeof defaultPrefs;
type EffectOnScreen = RoomEffect & { expires: number; age: number };
type Menu = { point: SignalPoint; left: number; top: number; dialog: HTMLDialogElement | null };
const preferenceContext = createContext<{
  prefs: Prefs;
  setPreference(name: keyof Prefs, value: boolean): void;
  openEffects(event: MouseEvent<HTMLButtonElement>): void;
  placeOnVideo(event: MouseEvent<HTMLButtonElement>): void;
  selectVideoPoint(event: MouseEvent<HTMLButtonElement>): void;
  placing: boolean;
} | null>(null);

export function RoomSignalSettings() {
  const value = useContext(preferenceContext);
  if (!value) return null;
  const { prefs, setPreference } = value;
  return <section className="settings-card signal-settings" data-signal-zone="preferences">
    <div className="signal-settings-title"><div className="settings-icon"><MousePointer2 size={19}/></div><b>Curseurs et effets</b></div>
    <label><span>Partager mon curseur</span><input type="checkbox" role="switch" checked={prefs.share} onChange={(event) => setPreference("share", event.target.checked)}/></label>
    <label><span>Voir les curseurs des autres</span><input type="checkbox" role="switch" checked={prefs.cursors} onChange={(event) => setPreference("cursors", event.target.checked)}/></label>
    <label><span>Voir les effets</span><input type="checkbox" role="switch" checked={prefs.effects} onChange={(event) => setPreference("effects", event.target.checked)}/></label>
  </section>;
}

export function RoomEffectButton({ video = false }: { video?: boolean }) {
  const value = useContext(preferenceContext);
  if (!value) return null;
  return <button className="button secondary room-effect-button" type="button"
    aria-haspopup={video ? undefined : "dialog"} aria-pressed={video ? value.placing : undefined}
    onClick={video ? value.placeOnVideo : value.openEffects}>
    <Sparkles size={16}/> {video ? "Effet sur la vidéo" : "Effets"}
  </button>;
}

export function RoomVideoEffectTarget() {
  const value = useContext(preferenceContext);
  const target = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (value?.placing) target.current?.focus();
  }, [value?.placing]);
  if (!value?.placing) return null;
  return <button ref={target} type="button" className="video-effect-target" onClick={value.selectVideoPoint}
    aria-label="Choisir la position de l’effet sur la vidéo. Entrée pour le centre, Échap pour annuler.">
    <span><Sparkles size={18}/> Clique où placer l’effet <small>Échap pour annuler</small></span>
  </button>;
}

function zoneAt(element: EventTarget | null) {
  return element instanceof Element ? element.closest<HTMLElement>("[data-signal-zone]") : null;
}

function relativePoint(root: HTMLElement, element: EventTarget | null, x: number, y: number) {
  const zone = zoneAt(element);
  if (zone && root.contains(zone)) {
    const rect = zone.getBoundingClientRect();
    const name = zone.dataset.signalZone;
    if (readPoint({ zone: name, x: 0, y: 0 })) {
      const point = normalizePoint(name as SignalZone, rect, x, y);
      if (point) return point;
    }
  }
  return normalizePoint("page", root.getBoundingClientRect(), x, y);
}

function markerPosition(root: HTMLElement, point: SignalPoint) {
  const element = point.zone === "page" ? root : root.querySelector(`[data-signal-zone="${point.zone}"]`);
  if (!element) return null;
  const container = root.getBoundingClientRect();
  const zone = element.getBoundingClientRect();
  if (!zone.width || !zone.height) return null;
  return { x: zone.left - container.left + zone.width * point.x, y: zone.top - container.top + zone.height * point.y,
    screenX: zone.left + zone.width * point.x, screenY: zone.top + zone.height * point.y };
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
    element.dataset.labelSide = current.screenX > document.documentElement.clientWidth - 180 ? "left" : "right";
    element.dataset.labelHeight = current.screenY > document.documentElement.clientHeight - 44 ? "up" : "down";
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
    const onScroll = () => position(false);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { observer.disconnect(); window.removeEventListener("scroll", onScroll); };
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
  const main = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [placing, setPlacing] = useState(false);
  const placementButton = useRef<HTMLButtonElement | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(defaultPrefs);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [cursors, setCursors] = useState<RoomCursor[]>([]);
  const [effects, setEffects] = useState<EffectOnScreen[]>([]);
  const pointer = useRef<SignalPoint | null>(null);
  const screenPointer = useRef<{ x: number; y: number } | null>(null);
  const flushPointer = useRef<() => void>(() => {});
  const dirty = useRef(false);
  const sharing = useRef(false);
  const desiredShare = useRef(false);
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
      desiredShare.current = false;
      sharing.current = false;
      dirty.current = false;
    }
  }

  useEffect(() => {
    if (!code || !prefsLoaded || !prefs.share) return;
    desiredShare.current = true;
    let active = true;
    let retry = 0;
    function enable() {
      if (!active) return;
      post({ action: "sharing", enabled: true, seq: nextSequence() }, true).then((response) => {
        if (!response.ok) throw new Error();
        if (active) {
          sharing.current = true;
          if (pointer.current) {
            dirty.current = true;
            flushPointer.current();
          }
        }
      }).catch(() => {
        if (active) retry = window.setTimeout(enable, 1500);
      });
    }
    enable();
    return () => {
      active = false;
      desiredShare.current = false;
      window.clearTimeout(retry);
      sharing.current = false;
      dirty.current = false;
      const seq = nextSequence();
      const disable = () => post({ action: "sharing", enabled: false, seq }, true);
      void disable().then((response) => {
        if (!response.ok && response.status !== 403) throw new Error();
      }).catch(() => {
        if (!desiredShare.current) void disable().catch(() => {});
      });
    };
  }, [code, prefsLoaded, prefs.share]);

  function hidePointer() {
    const wasVisible = pointer.current !== null || dirty.current;
    pointer.current = null;
    screenPointer.current = null;
    dirty.current = false;
    if (wasVisible && sharing.current) void post({ action: "pointer", point: null, seq: nextSequence() }, true).catch(() => {});
  }

  useEffect(() => {
    if (!code || !prefs.share) return;
    let active = true;
    let inFlight = 0;
    let lastSent = -Infinity;
    function flush(first = false) {
      const point = pointer.current;
      if (!active || inFlight >= 2 || !sharing.current || document.hidden || !point) return;
      const elapsed = performance.now() - lastSent;
      if (!first && elapsed < (dirty.current ? sampleInterval : stillRefreshInterval)) return;
      lastSent = performance.now();
      dirty.current = false;
      inFlight++;
      void post({ action: "pointer", point, seq: nextSequence() })
        .catch(() => { if (pointer.current && sharing.current) dirty.current = true; })
        .finally(() => { inFlight--; });
    }
    const sendNow = () => flush(true);
    flushPointer.current = sendNow;
    if (sharing.current) sendNow();
    const timer = window.setInterval(flush, 40);
    const visibility = () => { if (document.hidden) hidePointer(); };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", hidePointer);
    return () => {
      active = false;
      if (flushPointer.current === sendNow) flushPointer.current = () => {};
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", hidePointer);
    };
  }, [code, prefs.share]);

  function setPointer(x: number, y: number, element: EventTarget | null) {
    const root = main.current;
    if (!root) return;
    const next = relativePoint(root, element, x, y);
    if (!next) return;
    const first = !pointer.current;
    const previous = pointer.current;
    screenPointer.current = { x, y };
    pointer.current = next;
    dirty.current = dirty.current || previous?.zone !== next.zone || previous.x !== next.x || previous.y !== next.y;
    if (first) flushPointer.current();
  }

  function move(event: PointerEvent<HTMLElement>) {
    if (code && event.pointerType === "mouse") setPointer(event.clientX, event.clientY, event.target);
  }

  function pointToFrame(event: PointerEvent<HTMLElement>) {
    if (!code || event.pointerType !== "mouse") return;
    const current = main.current;
    const related = event.relatedTarget;
    if (!current) return;
    const target = related instanceof Element ? related : document.elementFromPoint(event.clientX, event.clientY);
    if (target instanceof HTMLIFrameElement && current.contains(target) && zoneAt(target)?.dataset.signalZone === "stage") {
      setPointer(event.clientX, event.clientY, target);
    }
  }

  function leaveSurface(event: PointerEvent<HTMLElement>) {
    const root = main.current;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (root && target instanceof HTMLIFrameElement && root.contains(target) && zoneAt(target)?.dataset.signalZone === "stage") {
      setPointer(event.clientX, event.clientY, target);
      return;
    }
    hidePointer();
  }

  useEffect(() => {
    if (!code) return;
    const updatePointerAfterScroll = () => {
      const screen = screenPointer.current;
      if (screen) setPointer(screen.x, screen.y, document.elementFromPoint(screen.x, screen.y));
    };
    window.addEventListener("scroll", updatePointerAfterScroll, { passive: true });
    return () => window.removeEventListener("scroll", updatePointerAfterScroll);
  }, [code]);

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
        if (active && !document.hidden && Date.now() - lastReceived > 3500) setCursors([]);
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
    setMenu(null);
    if (modalOpen) setPlacing(false);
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

  useEffect(() => {
    if (!placing) return;
    function cancel(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setPlacing(false);
      placementButton.current?.focus({ preventScroll: true });
    }
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [placing]);

  function openAt(point: SignalPoint, x: number, y: number, trigger: HTMLElement | null, target?: EventTarget | null) {
    opener.current = trigger;
    const dialog = target instanceof Element ? target.closest<HTMLDialogElement>("dialog[open]") : null;
    setMenu({ point, ...popupPosition(x, y, document.documentElement.clientWidth, document.documentElement.clientHeight), dialog });
  }

  function contextualEffects(event: MouseEvent<HTMLElement>) {
    const root = main.current;
    if (!code || !root || (event.target instanceof Element && menuRef.current?.contains(event.target))) return;
    const point = relativePoint(root, event.target, event.clientX, event.clientY);
    if (!point) return;
    event.preventDefault();
    if (placing) setPlacing(false);
    const trigger = placing ? placementButton.current : document.activeElement;
    openAt(point, event.clientX, event.clientY, trigger instanceof HTMLElement ? trigger : null, event.target);
  }

  function openEffects(event: MouseEvent<HTMLButtonElement>) {
    const root = main.current;
    if (!root) return;
    const area = event.currentTarget.getBoundingClientRect();
    const point = relativePoint(root, event.currentTarget, area.left + area.width / 2, area.top + area.height / 2);
    if (point) openAt(point, area.left, area.bottom + 5, event.currentTarget);
  }

  function placeOnVideo(event: MouseEvent<HTMLButtonElement>) {
    placementButton.current = event.currentTarget;
    setMenu(null);
    setPlacing((previous) => !previous);
  }

  function selectVideoPoint(event: MouseEvent<HTMLButtonElement>) {
    const root = main.current;
    if (!root) return;
    const area = event.currentTarget.getBoundingClientRect();
    const x = event.detail === 0 ? area.left + area.width / 2 : event.clientX;
    const y = event.detail === 0 ? area.top + area.height / 2 : event.clientY;
    const point = relativePoint(root, event.currentTarget, x, y);
    setPlacing(false);
    if (point) openAt(point, x, y, placementButton.current);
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

  const effectMenu = menu && <div ref={menuRef} role="dialog" aria-label="Choisir un effet" className="effect-menu"
    style={{ left: menu.left, top: menu.top }} onKeyDown={(event) => {
      if (event.key === "Escape") { event.stopPropagation(); closeMenu(); }
    }}>
    <b>Envoyer un effet</b>
    {(Object.keys(roomEffects) as EffectKind[]).map((kind) =>
      <button type="button" key={kind} onClick={() => void sendEffect(kind)}><span aria-hidden="true">{roomEffects[kind].icon}</span>{roomEffects[kind].label}</button>)}
  </div>;
  return <preferenceContext.Provider value={{ prefs, setPreference, openEffects, placeOnVideo, selectVideoPoint, placing }}>
    <div ref={main} className="site room-surface" onPointerMove={move} onPointerDownCapture={move} onPointerOut={pointToFrame}
      onPointerLeave={leaveSurface} onContextMenu={contextualEffects}>
      {children}
      {code && <div className="room-signal-layer" aria-hidden="true">
        {prefs.cursors && cursors.map((cursor) => <Marker root={main} point={cursor} key={cursor.id} className="room-cursor">
          <span className="cursor-icon"><MousePointer2 size={32} className="cursor-outline"/><MousePointer2 size={32} className="cursor-fill"/></span><b>{cursor.name}</b>
        </Marker>)}
        {prefs.effects && effects.map((effect) => <Marker root={main} point={effect} key={effect.id} className="room-effect-marker">
          <VisualEffect effect={effect}/>
        </Marker>)}
      </div>}
      {effectMenu && (menu?.dialog ? createPortal(effectMenu, menu.dialog) : effectMenu)}
    </div>
  </preferenceContext.Provider>;
}
