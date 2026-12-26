"use client";

import { Diamond, FileVideo, Flower2, Image, MousePointer2, Navigation, Rocket, Smile, Sparkles, X, Zap } from "lucide-react";
import {
  createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type MouseEvent, type PointerEvent, type ReactNode, type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { cursorEdge, cursorImageId, cursorImagePath, cursorPngBytes, defaultCursorSize, maxCursorSize, maxNativeCursorSize, minCursorSize } from "@/lib/cursor-png";
import { makeCursorPng, nativeCursorCss } from "./cursor-png";
import type { BoardQuickImage, BoardQuickVideo } from "./room-board";
import { activeEffectDrops, copiesInLayer, cursorAnimations, cursorSkins, defaultAppearance, defaultEffectCopies, effectLifetime,
  defaultEffectSpread, effectsPerDrop, effectSelection, maxEffectCopies, normalizePoint, validEffectCopies, validEffectSpread,
  popupPosition, readAppearance, readPoint, roomEffects, type CursorAnimation, type CursorAppearance, type CursorSkin,
  type EffectKind, type RoomCursor, type RoomEffect, type RoomSignals, type SignalPoint, type SignalZone } from "@/lib/room-signals";

import { cursorFollowDuration, effectIntensity, effectParticle, effectParticles, effectRange, effectVisuals, readEffectLevel,
  trailDuration, trailSegment, trailSegments, type EffectLevel } from "./signal-visuals";
import { createEffectImages, type EffectImages, type PreparedPicture } from "./effect-images";
import { EffectSlider, PictureBurst, PictureControls, PicturePreview } from "./effect-picture";

const sampleInterval = 100;
const cursorFeedInterval = 145;
const stillRefreshInterval = 520;
const effectFeedInterval = 480;
const preferenceKey = "projection-room-preferences";
const copiesKey = "projection-effect-copies";
const spreadKey = "projection-effect-spread";
const defaultPrefs = {
  share: false, cursors: true, effects: true, cursorEffects: true, selfCursorEffects: true,
  showOwnCursorStyle: false, appearance: defaultAppearance, png: "",
  intensity: "normal" as EffectLevel, range: "normal" as EffectLevel,
  videoIntensity: undefined as EffectLevel | undefined, videoRange: undefined as EffectLevel | undefined,
};
type Prefs = typeof defaultPrefs;
type TogglePreference = "share" | "cursors" | "effects" | "cursorEffects" | "selfCursorEffects" | "showOwnCursorStyle";
type EffectPreference = "intensity" | "range" | "videoIntensity" | "videoRange";
type EffectLevels = { intensity: EffectLevel; range: EffectLevel };
type EffectOnScreen = RoomEffect & { expires: number; age: number };
type Menu = {
  point: SignalPoint | null; video: boolean;
  x: number; y: number; dialog: HTMLDialogElement | null;
};
type Armed = { kinds: EffectKind[]; video: boolean; picture?: PreparedPicture };
const preferenceContext = createContext<{
  prefs: Prefs;
  setPreference(name: TogglePreference, value: boolean): void;
  setEffectLevel(name: EffectPreference, value: EffectLevel): void;
  setAppearance(value: CursorAppearance, showStyle?: boolean): void;
  setCursorPng(value: string): void;
  openEffects(event: MouseEvent<HTMLButtonElement>, video: boolean): void;
  dropAtVideoCenter(): void;
  armed: Armed | null;
} | null>(null);

function effectLevels(prefs: Prefs, video: boolean): EffectLevels {
  return {
    intensity: (video ? prefs.videoIntensity : undefined) ?? prefs.intensity,
    range: (video ? prefs.videoRange : undefined) ?? prefs.range,
  };
}

function showsLocalCursorEffects(prefs: Prefs) {
  return prefs.selfCursorEffects && prefs.appearance.animation !== "none";
}

function rendersLocalCursor(prefs: Prefs) {
  return prefs.showOwnCursorStyle && (!prefs.png || (prefs.appearance.size ?? cursorEdge) > maxNativeCursorSize);
}

function EffectDisplaySettings({ video = false }: { video?: boolean }) {
  const value = useContext(preferenceContext);
  if (!value) return null;
  const { prefs, setEffectLevel } = value;
  const { intensity, range } = effectLevels(prefs, video);
  return <div className="effect-display-settings" role="group" aria-label={video ? "Affichage des effets vidéo" : "Affichage des effets"}>
    <label>Intensité des effets
      <select value={intensity} onChange={(event) => setEffectLevel(video ? "videoIntensity" : "intensity", readEffectLevel(event.currentTarget.value))}>
        {Object.entries(effectIntensity).map(([key, setting]) => <option key={key} value={key}>{setting.label}</option>)}
      </select>
    </label>
    <label>Portée des effets
      <select value={range} onChange={(event) => setEffectLevel(video ? "videoRange" : "range", readEffectLevel(event.currentTarget.value))}>
        {Object.entries(effectRange).map(([key, setting]) => <option key={key} value={key}>{setting.label}</option>)}
      </select>
    </label>
  </div>;
}

export function RoomSignalSettings() {
  const value = useContext(preferenceContext);
  const [readingPng, setReadingPng] = useState(false);
  const [pngError, setPngError] = useState("");
  if (!value) return null;
  const { prefs, setPreference, setAppearance, setCursorPng } = value;
  const size = prefs.appearance.size ?? (prefs.png ? cursorEdge : defaultCursorSize);
  return <section className="settings-card signal-settings" data-signal-zone="preferences">
    <div className="signal-settings-title"><div className="settings-icon"><MousePointer2 size={19}/></div><b>Curseurs et effets</b></div>
    <label><span>Partager mon curseur</span><input type="checkbox" role="switch" checked={prefs.share} onChange={(event) => setPreference("share", event.target.checked)}/></label>
    <label><span>Voir les curseurs des autres</span><input type="checkbox" role="switch" checked={prefs.cursors} onChange={(event) => setPreference("cursors", event.target.checked)}/></label>
    <label><span>Voir les effets</span><input type="checkbox" role="switch" checked={prefs.effects} onChange={(event) => setPreference("effects", event.target.checked)}/></label>
    <label><span>Voir les animations des autres curseurs</span><input type="checkbox" role="switch" checked={prefs.cursorEffects}
      onChange={(event) => setPreference("cursorEffects", event.target.checked)}/></label>
    <label><span>Voir mon style de curseur</span><input type="checkbox" role="switch" checked={prefs.showOwnCursorStyle}
      onChange={(event) => setPreference("showOwnCursorStyle", event.target.checked)}/></label>
    <label><span>Voir l’animation de mon curseur</span><input type="checkbox" role="switch" checked={prefs.selfCursorEffects}
      onChange={(event) => setPreference("selfCursorEffects", event.target.checked)}/></label>
    <EffectDisplaySettings/>
    <div className="cursor-personalization">
      <label>Style du curseur<select value={prefs.appearance.skin} onChange={(event) => {
        const appearance = readAppearance({ ...prefs.appearance, skin: event.target.value });
        if (appearance) setAppearance(appearance, true);
      }}>{Object.entries(cursorSkins).map(([key, skin]) => <option key={key} value={key}>{skin.label}</option>)}</select></label>
      <label>Animation du curseur<select value={prefs.appearance.animation} onChange={(event) => {
        const appearance = readAppearance({ ...prefs.appearance, animation: event.target.value });
        if (appearance) setAppearance(appearance);
      }}>{Object.entries(cursorAnimations).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label className="cursor-size">Taille du curseur <span>{size} px</span>
        <input type="range" min={minCursorSize} max={maxCursorSize} value={size} aria-label="Taille du curseur" aria-valuetext={`${size} pixels`}
          onChange={(event) => setAppearance({ ...prefs.appearance, size: Number(event.currentTarget.value) }, true)}/>
      </label>
      <div className="cursor-preview" aria-hidden="true">
        <CursorGlyph {...prefs.appearance} size={Math.min(size, maxNativeCursorSize)} imageSrc={prefs.png} preview/>
        <span>{size > maxNativeCursorSize ? "Aperçu réduit" : "Aperçu"}</span>
      </div>
    </div>
    <div className="cursor-png-settings">
      <label>Image du curseur <input type="file" accept=".png,image/png" disabled={readingPng}
        aria-describedby="cursor-png-limit" onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          setReadingPng(true);
          setPngError("");
          try { setCursorPng(await makeCursorPng(file)); }
          catch (error) { setPngError(error instanceof Error ? error.message : "Impossible de lire ce PNG."); }
          finally { setReadingPng(false); }
        }}/></label>
      <small id="cursor-png-limit">Pour un curseur net à 100 px, choisis un PNG d’au moins 200 px sur son côté le plus long.</small>
      {prefs.png && <button className="button secondary" type="button" onClick={() => { setPngError(""); setCursorPng(""); }}>Retirer le PNG</button>}
      {pngError && <p role="alert">{pngError}</p>}
    </div>
  </section>;
}

export function RoomEffectButton({ video = false }: { video?: boolean }) {
  const value = useContext(preferenceContext);
  if (!value) return null;
  return <button className="button secondary room-effect-button" type="button" aria-haspopup="dialog"
    data-deposit-control onClick={(event) => value.openEffects(event, video)}>
    <Sparkles size={16}/> {video ? "Effets sur la vidéo" : "Effets"}
  </button>;
}

export function RoomVideoEffectTarget() {
  const value = useContext(preferenceContext);
  if (!value?.armed) return null;
  return <button type="button" tabIndex={-1} className="video-effect-target" onClick={value.dropAtVideoCenter}
    aria-label="Déposer les effets au centre de la vidéo">
    <span><Sparkles size={18}/> Clique où déposer les effets</span>
  </button>;
}

export function RoomYoutubePointerSurface({ onClick }: { onClick?(): void }) {
  const value = useContext(preferenceContext);
  if (!value) return null;
  const { prefs } = value;
  const followsPointer = prefs.share || rendersLocalCursor(prefs);
  if (!followsPointer && !showsLocalCursorEffects(prefs)) return null;
  return <div className="youtube-pointer-surface" data-local-only={!followsPointer || undefined}
    aria-hidden="true" onClick={onClick}/>;
}

const cursorIcons = { mint: MousePointer2, comet: Navigation, diamond: Diamond, bolt: Zap, flower: Flower2, rocket: Rocket };

function CursorGlyph({ skin, animation, size, imageSrc, preview = false, decorationsOnly = false }: {
  skin?: CursorSkin; animation?: CursorAnimation; size?: number; imageSrc?: string; preview?: boolean; decorationsOnly?: boolean;
}) {
  const [failedSrc, setFailedSrc] = useState("");
  const showImage = Boolean(imageSrc && imageSrc !== failedSrc);
  const appearance = readAppearance({ skin, animation }) ?? defaultAppearance;
  const edge = size ?? (imageSrc ? cursorEdge : defaultCursorSize);
  const Icon = cursorIcons[appearance.skin];
  return <span className="cursor-icon" data-cursor-skin={appearance.skin} data-cursor-animation={appearance.animation}
    data-cursor-image={showImage || undefined}
    style={{ "--cursor-color": cursorSkins[appearance.skin].color,
      "--cursor-render-size": `${edge}px`, "--cursor-scale": edge / 32 } as React.CSSProperties}>
    {appearance.animation !== "none" && (appearance.animation !== "trail" || preview) && <span className="cursor-animation" aria-hidden="true"><i/><i/><i/></span>}
    {!decorationsOnly && (showImage ? <img src={imageSrc} alt="" draggable={false} onError={() => setFailedSrc(imageSrc || "")}/>
      : <><Icon size={32} className="cursor-outline"/><Icon size={32} className="cursor-fill"/></>)}
  </span>;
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

function Marker({ root, point, children, className, trailColor, cursorSize = defaultCursorSize, renderCursor = false }: {
  root: RefObject<HTMLElement | null>;
  point: SignalPoint;
  children: ReactNode;
  className: string;
  trailColor?: string;
  cursorSize?: number;
  renderCursor?: boolean;
}) {
  const marker = useRef<HTMLSpanElement>(null);
  const trail = useRef<(HTMLSpanElement | null)[]>([]);
  const trailAnimations = useRef<(Animation | undefined)[]>([]);
  const nextTrail = useRef(0);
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
    element.dataset.labelSide = current.screenX > document.documentElement.clientWidth - 155 - cursorSize * .58 ? "left" : "right";
    element.dataset.labelHeight = current.screenY > document.documentElement.clientHeight - 22 - cursorSize * .73 ? "up" : "down";
    if (last.current?.x === current.x && last.current?.y === current.y && last.current?.zone === point.zone) return;
    const previous = last.current;
    const local = className === "local-cursor-effects";
    const follow = Boolean(animate && previous && (previous.zone === point.zone
      || Math.hypot(current.x - previous.x, current.y - previous.y) < 130));
    element.dataset.animate = String(follow);
    if (trailColor && follow && previous
      && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const renderedTransform = !local && typeof DOMMatrixReadOnly !== "undefined" ? getComputedStyle(element).transform : "none";
      const drawn = renderedTransform === "none" ? null : new DOMMatrixReadOnly(renderedTransform);
      const segment = trailSegment(drawn ? { x: drawn.m41, y: drawn.m42 } : previous, current);
      if (segment) {
        const index = nextTrail.current++ % trailSegments;
        const segmentNode = trail.current[index];
        if (segmentNode?.animate) {
          trailAnimations.current[index]?.cancel();
          segmentNode.style.width = `${segment.length}px`;
          const transform = `translate3d(${segment.x}px, ${segment.y}px, 0) rotate(${segment.angle}rad)`;
          trailAnimations.current[index] = segmentNode.animate([
            { opacity: 0.48, transform: `${transform} scaleX(0.015)` },
            { opacity: 0.9, transform: `${transform} scaleX(1)`, offset: (local ? 55 : cursorFollowDuration) / trailDuration, easing: "ease-out" },
            { opacity: 0.32, transform: `${transform} scaleX(1)`, offset: 0.52, easing: "ease-in-out" },
            { opacity: 0, transform: `${transform} scaleX(1) scaleY(.4)` },
          ], { duration: trailDuration, easing: "linear" });
        }
      }
    }
    element.style.transform = `translate3d(${current.x}px, ${current.y}px, 0)`;
    last.current = { ...current, zone: point.zone };
  }

  useLayoutEffect(() => position(true), [root, point.zone, point.x, point.y, cursorSize]);
  useLayoutEffect(() => {
    const boundary = root.current;
    if (!boundary) return;
    const observer = new ResizeObserver(() => position(false));
    observer.observe(boundary);
    const target = boundary.querySelector(`[data-signal-zone="${point.zone}"]`);
    if (target) observer.observe(target);
    const onScroll = () => position(false);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("projection-layout", onScroll);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("projection-layout", onScroll);
    };
  }, [root, point.zone, cursorSize]);

  return <>
    {trailColor && Array.from({ length: trailSegments }, (_, index) =>
      <span key={index} ref={(node) => { trail.current[index] = node; }} className="cursor-path"
        style={{ "--cursor-color": trailColor } as React.CSSProperties}/>)}
    <span ref={marker} className={className} data-render-cursor={renderCursor || undefined}
      style={{ "--cursor-size": `${cursorSize}px` } as React.CSSProperties}>{children}</span>
  </>;
}

function LocalCursor({ root, appearance, size, renderCursor, imageSrc }: {
  root: RefObject<HTMLDivElement | null>; appearance: CursorAppearance; size: number; renderCursor: boolean; imageSrc: string;
}) {
  const [point, setPoint] = useState<SignalPoint | null>(null);
  const hasTrail = appearance.animation === "trail" || appearance.animation === "comet";
  useEffect(() => {
    const surface = root.current;
    if (!surface) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let last = -Infinity;
    let pending: { x: number; y: number } | null = null;
    function draw(now: number) {
      frame = 0;
      if (!pending) return;
      if (!renderCursor && hasTrail && now - last < 32) {
        frame = requestAnimationFrame(draw);
        return;
      }
      const { x, y } = pending;
      pending = null;
      last = now;
      if (surface) setPoint(normalizePoint("page", surface.getBoundingClientRect(), x, y));
    }
    function move(event: globalThis.PointerEvent) {
      if (event.pointerType !== "mouse" || (reduced.matches && !renderCursor)) return;
      if (event.target instanceof Element && event.target.closest("dialog:modal")) {
        hide();
        return;
      }
      pending = { x: event.clientX, y: event.clientY };
      if (!frame) frame = requestAnimationFrame(draw);
    }
    function hide() {
      cancelAnimationFrame(frame);
      frame = 0;
      pending = null;
      setPoint(null);
    }
    function intoFrame(event: globalThis.PointerEvent) {
      if (event.relatedTarget instanceof HTMLIFrameElement) hide();
    }
    surface.addEventListener("pointermove", move);
    surface.addEventListener("pointerover", move);
    surface.addEventListener("pointerleave", hide);
    surface.addEventListener("pointerout", intoFrame);
    window.addEventListener("blur", hide);
    reduced.addEventListener("change", hide);
    return () => {
      cancelAnimationFrame(frame);
      surface.removeEventListener("pointermove", move);
      surface.removeEventListener("pointerover", move);
      surface.removeEventListener("pointerleave", hide);
      surface.removeEventListener("pointerout", intoFrame);
      window.removeEventListener("blur", hide);
      reduced.removeEventListener("change", hide);
    };
  }, [root, hasTrail, renderCursor]);

  if (!point) return null;
  return <Marker root={root} point={point} className="local-cursor-effects" cursorSize={size} renderCursor={renderCursor}
    trailColor={hasTrail ? cursorSkins[appearance.skin].color : undefined}>
    <CursorGlyph {...appearance} size={size} imageSrc={imageSrc} decorationsOnly={!renderCursor}/>
  </Marker>;
}

const VisualEffect = memo(function VisualEffect({ effect, intensity, range, images, onDecoded }: {
  effect: EffectOnScreen; images: EffectImages; onDecoded(eventId: string): void;
} & EffectLevels) {
  const spread = effect.spread ?? defaultEffectSpread;
  if (effect.image) return <PictureBurst images={images} id={effect.image} copies={effect.copies ?? 1} spread={spread}
    kind={effect.kind} range={range} intensity={intensity} age={effect.age} eventId={effect.id} onDecoded={onDecoded}/>;
  const level = effectIntensity[intensity];
  const kinds = effect.kinds ?? [effect.kind];
  return <>{kinds.map((kind, slot) => {
    const { icon, color } = roomEffects[kind];
    const { size, duration } = effectVisuals[kind];
    const count = effect.copies ? copiesInLayer(effect.copies, kinds.length, slot)
      : Math.min(Math.round(effectParticles(kind) * level.count), copiesInLayer(maxEffectCopies, kinds.length, slot));
    return <span key={kind} className={`visual-effect effect-${kind}`} data-effect-kind={kind} data-effect-intensity={intensity}
      data-copies={effect.copies} data-spread={spread}
      style={{ "--effect-size": `${size * level.size}px`, "--effect-color": color, "--effect-duration": `${duration}ms`,
        "--effect-glow": `${level.glow}px`, "--effect-reach": effectRange[range].scale * spread / 100,
        "--burst-age": `${-effect.age}ms` } as React.CSSProperties}>
      {Array.from({ length: count }, (_, index) => {
        const { x, y } = effectParticle(kind, index, slot, count);
        return <i key={index} style={{
          "--dx": `${x}vw`, "--dy": `${y}vh`, "--hue": (index * 47 + slot * 37 + 25) % 360,
          animationDelay: `${(index % 3) * 26 - effect.age}ms`,
        } as React.CSSProperties}>{icon}</i>;
      })}
    </span>;
  })}</>;
});

export function RoomSurface({ code, modalOpen, getToken, children, onError, surfaceRef, cinema, cinemaControls, quickVideo, quickImage }: {
  code?: string;
  modalOpen: boolean;
  getToken(): string;
  children: ReactNode;
  onError(message: string): void;
  surfaceRef?: RefObject<HTMLDivElement | null>;
  cinema?: boolean;
  cinemaControls?: boolean;
  quickVideo?: BoardQuickVideo | null;
  quickImage?: BoardQuickImage | null;
}) {
  const main = useRef<HTMLDivElement>(null);
  const connectSurface = useCallback((element: HTMLDivElement | null) => {
    main.current = element;
    if (surfaceRef) surfaceRef.current = element;
  }, [surfaceRef]);
  const menuRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [copies, setCopies] = useState(defaultEffectCopies);
  const [spread, setSpread] = useState(defaultEffectSpread);
  const [pictureMode, setPictureMode] = useState(false);
  const [picture, setPicture] = useState<PreparedPicture | null>(null);
  const [motion, setMotion] = useState<EffectKind>("spark");
  const [sendingPicture, setSendingPicture] = useState(false);
  const images = useMemo(() => createEffectImages(code ?? "", getToken), [code, getToken]);
  const [armed, setArmed] = useState<Armed | null>(null);
  const selected = armed?.kinds ?? [];
  const loaded = useRef<Armed | null>(null);
  const placementCursor = useRef<HTMLSpanElement>(null);
  const [prefs, setPrefs] = useState<Prefs>(defaultPrefs);
  const prefsRef = useRef<Prefs>(defaultPrefs);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [nativePng, setNativePng] = useState<{ source: string; css: string } | null>(null);
  const pngBytes = useMemo(() => cursorPngBytes(prefs.png), [prefs.png]);
  const [sharingReady, setSharingReady] = useState(false);
  const [cursors, setCursors] = useState<RoomCursor[]>([]);
  const [effects, setEffects] = useState<EffectOnScreen[]>([]);
  const pointer = useRef<SignalPoint | null>(null);
  const screenPointer = useRef<{ x: number; y: number } | null>(null);
  const flushPointer = useRef<() => void>(() => {});
  const dirty = useRef(false);
  const sharing = useRef(false);
  const desiredShare = useRef(false);
  const sequence = useRef(0);
  const appearanceRef = useRef<CursorAppearance>(defaultAppearance);
  const uploads = useRef(Promise.resolve());
  const receivesEffects = useRef(true);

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
      const savedCopies = Number(localStorage.getItem(copiesKey));
      if (validEffectCopies(savedCopies)) setCopies(savedCopies);
      const savedSpread = Number(localStorage.getItem(spreadKey));
      if (validEffectSpread(savedSpread)) setSpread(savedSpread);
      const saved = JSON.parse(localStorage.getItem(preferenceKey) || "{}");
      const bytes = cursorPngBytes(saved.png);
      const { skin, animation, size } = readAppearance(saved.appearance) ?? defaultAppearance;
      appearanceRef.current = { skin, animation, size };
      receivesEffects.current = saved.effects !== false;
      prefsRef.current = {
        share: saved.share === true,
        cursors: typeof saved.cursors === "boolean" ? saved.cursors : localStorage.getItem("projection-cursors") !== "off",
        effects: receivesEffects.current,
        cursorEffects: typeof saved.cursorEffects === "boolean" ? saved.cursorEffects : receivesEffects.current,
        selfCursorEffects: saved.selfCursorEffects !== false,
        showOwnCursorStyle: typeof saved.showOwnCursorStyle === "boolean"
          ? saved.showOwnCursorStyle : Boolean(bytes) || skin !== defaultAppearance.skin || size !== undefined,
        intensity: readEffectLevel(saved.intensity),
        range: readEffectLevel(saved.range),
        videoIntensity: saved.videoIntensity === undefined ? undefined : readEffectLevel(saved.videoIntensity),
        videoRange: saved.videoRange === undefined ? undefined : readEffectLevel(saved.videoRange),
        appearance: appearanceRef.current,
        png: bytes ? saved.png : "",
      };
      setPrefs(prefsRef.current);
    } catch { setPrefs(defaultPrefs); }
    setPrefsLoaded(true);
  }, []);

  const nativeSize = prefs.appearance.size ?? cursorEdge;
  const renderCursor = rendersLocalCursor(prefs);
  useEffect(() => {
    const source = prefs.png;
    if (!prefs.showOwnCursorStyle || !pngBytes || renderCursor) return;
    let active = true;
    void nativeCursorCss(source, pngBytes, nativeSize).then((css) => {
      if (active) setNativePng({ source, css });
    }).catch(() => {});
    return () => { active = false; };
  }, [prefs.png, prefs.showOwnCursorStyle, pngBytes, nativeSize, renderCursor]);

  function setPreference(name: TogglePreference, value: boolean) {
    if (name === "effects") receivesEffects.current = value;
    savePreferences({ [name]: value });
    if (name === "share" && !value) {
      desiredShare.current = false;
      sharing.current = false;
      dirty.current = false;
      setSharingReady(false);
      appearanceRef.current = { ...appearanceRef.current, image: undefined };
    }
  }

  function setAppearance(appearance: CursorAppearance, showStyle = false) {
    appearanceRef.current = { ...appearance, image: appearanceRef.current.image };
    savePreferences(showStyle ? { appearance, showOwnCursorStyle: true } : { appearance });
    if (sharing.current && pointer.current) {
      dirty.current = true;
      flushPointer.current();
    }
  }

  function savePreferences(changes: Partial<Prefs>) {
    const next = { ...prefsRef.current, ...changes };
    prefsRef.current = next;
    setPrefs(next);
    try { localStorage.setItem(preferenceKey, JSON.stringify(next)); } catch {}
  }

  function setCursorPng(png: string) {
    if (prefsRef.current.png === png) return;
    appearanceRef.current = { ...appearanceRef.current, image: undefined };
    savePreferences(png ? { png, showOwnCursorStyle: true } : { png });
    flushPointer.current();
  }

  useEffect(() => {
    if (!code || !prefs.share || !pngBytes || !sharingReady) return;
    let active = true;
    uploads.current = uploads.current.then(async () => {
      if (!active) return;
      const response = await fetch(cursorImagePath(code), {
        method: "PUT", headers: { "X-Projection-Session": getToken(), "Content-Type": "image/png" }, body: pngBytes,
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error();
      const { image } = await response.json() as { image: string };
      if (!cursorImageId.test(image)) throw new Error();
      if (active) {
        appearanceRef.current = { ...appearanceRef.current, image };
        flushPointer.current();
      }
    }).catch(() => { if (active) onError("Le PNG du curseur n’a pas pu être partagé."); });
    return () => { active = false; };
  }, [code, prefs.share, pngBytes, sharingReady, getToken, onError]);

  useEffect(() => {
    if (!code || !prefsLoaded || !prefs.share) return;
    desiredShare.current = true;
    let active = true;
    let retry = 0;
    function enable() {
      if (!active) return;
      post({ action: "sharing", enabled: true, seq: nextSequence(), appearance: appearanceRef.current }, true).then((response) => {
        if (!response.ok) throw new Error();
        if (active) {
          sharing.current = true;
          setSharingReady(true);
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
      void post({ action: "pointer", point, seq: nextSequence(), appearance: appearanceRef.current })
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
    if (placementCursor.current && event.pointerType !== "touch") placeCursor(event.clientX, event.clientY);
    if (code && event.pointerType === "mouse") setPointer(event.clientX, event.clientY, event.target);
  }

  function placeCursor(x: number, y: number) {
    const node = placementCursor.current;
    if (!node) return;
    node.hidden = false;
    node.style.transform = "translate3d(" + Math.max(0, Math.min(window.innerWidth - node.offsetWidth, x + 12)) + "px," +
      Math.max(0, Math.min(window.innerHeight - 38, y + 14)) + "px,0)";
  }

  function enterNativeFrame(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "mouse" && event.relatedTarget instanceof HTMLIFrameElement) hidePointer();
  }

  function leaveSurface(event: PointerEvent<HTMLElement>) {
    if (placementCursor.current) placementCursor.current.hidden = true;
    if (event.pointerType === "mouse") hidePointer();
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

  const pictureDecoded = useCallback((eventId: string) => {
    const now = Date.now();
    setEffects(current => current.map(item => item.id === eventId ? { ...item, expires: now + effectLifetime - item.age } : item));
  }, []);

  function receiveEffects(recent: RoomEffect[], asOf: number) {
    const now = Date.now();
    setEffects((previous) => {
      const live = previous.filter((entry) => entry.expires > now);
      const additions = recent.flatMap((entry) => {
        const age = Math.max(0, asOf - entry.at);
        if (age >= effectLifetime || live.some((saved) => saved.id === entry.id)) return [];
        // Start the local lifetime of a new picture only once the shared resource has decoded.
        const loading = entry.image ? 10_000 : 0;
        return [{ ...entry, age, expires: now + loading + effectLifetime - age }];
      });
      return live.length === previous.length && !additions.length ? previous : [...live, ...additions.reverse()].slice(-activeEffectDrops);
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
    const query = new URLSearchParams({ c: prefs.cursors ? "1" : "0", e: prefs.effects ? "1" : "0", visuals: "3" });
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
            return cursor.id === next.id && cursor.name === next.name && cursor.zone === next.zone && cursor.x === next.x && cursor.y === next.y && cursor.skin === next.skin && cursor.animation === next.animation && cursor.image === next.image && cursor.size === next.size;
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

  function clearArmed(restoreFocus: boolean) {
    loaded.current = null;
    setArmed(null);
    if (restoreFocus) opener.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    setMenu(null);
    if (modalOpen) clearArmed(false);
  }, [modalOpen]);

  useLayoutEffect(() => {
    const panel = menuRef.current;
    if (!menu || !panel) return;
    const position = () => {
      const { left, top } = popupPosition(menu.x, menu.y, document.documentElement.clientWidth, document.documentElement.clientHeight,
        panel.offsetWidth, panel.offsetHeight);
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector("button")?.focus({ preventScroll: true });
    function closeOutside(event: globalThis.PointerEvent) {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) setMenu(null);
    }
    const closeOnResize = () => setMenu(null);
    const closeOnScroll = (event: Event) => {
      if (!(event.target instanceof Node && menuRef.current?.contains(event.target))) setMenu(null);
    };
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("resize", closeOnResize);
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("resize", closeOnResize);
      window.removeEventListener("scroll", closeOnScroll, true);
    };
  }, [menu]);

  useEffect(() => {
    if (!armed) return;
    const last = screenPointer.current;
    if (last) placeCursor(last.x, last.y);
    function cancel(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        setMenu(null);
        clearArmed(true);
      }
    }
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [armed]);

  function openAt(point: SignalPoint | null, x: number, y: number, trigger: HTMLElement | null, video: boolean, target?: EventTarget | null) {
    opener.current = trigger;
    const dialog = target instanceof Element ? target.closest<HTMLDialogElement>("dialog[open]") : null;
    setMenu({ point, video, x, y, dialog });
  }

  function contextualEffects(event: MouseEvent<HTMLElement>) {
    const root = main.current;
    if (!code || !root || (event.target instanceof Element && menuRef.current?.contains(event.target))) return;
    const point = relativePoint(root, event.target, event.clientX, event.clientY);
    if (!point) return;
    event.preventDefault();
    const trigger = loaded.current ? opener.current : document.activeElement;
    if (loaded.current) clearArmed(false);
    openAt(point, event.clientX, event.clientY, trigger instanceof HTMLElement ? trigger : null, point.zone === "stage", event.target);
  }

  function openEffects(event: MouseEvent<HTMLButtonElement>, video: boolean) {
    const area = event.currentTarget.getBoundingClientRect();
    openAt(null, area.left, area.bottom + 5, event.currentTarget, video);
  }

  function closeMenu() {
    setMenu(null);
    opener.current?.focus({ preventScroll: true });
  }

  function changeCopies(value: number) {
    setCopies(value);
    try { localStorage.setItem(copiesKey, String(value)); } catch {}
  }

  function changeSpread(value: number) {
    setSpread(value);
    try { localStorage.setItem(spreadKey, String(value)); } catch {}
  }

  async function sendEffects(kinds: EffectKind[], point: SignalPoint, file?: PreparedPicture) {
    if (file) setSendingPicture(true);
    try {
      const input = { action: "effects", point, kinds, copies, spread };
      const image = file ? await images.share(file) : undefined;
      let response = await post({ ...input, image });
      if (response.status === 410 && file && image) {
        response = await post({ ...input, image: await images.share(file, image) });
      }
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        const message = detail && typeof detail === "object" && "error" in detail && typeof detail.error === "string" ? detail.error : "";
        throw new Error(message || "Les effets n’ont pas pu être envoyés.");
      }
      const effect: RoomEffect = await response.json();
      if (receivesEffects.current) receiveEffects([effect], effect.at);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Les effets n’ont pas pu être envoyés.");
    } finally { if (file) setSendingPicture(false); }
  }

  function drop(point: SignalPoint) {
    const current = loaded.current;
    if (!current) return;
    clearArmed(true);
    setMenu(null);
    void sendEffects(current.kinds, point, current.picture);
  }

  function pickPicture(file: PreparedPicture) {
    if (!menu) return;
    closeMenu();
    if (menu.point) {
      void sendEffects([motion], menu.point, file);
    } else {
      const next = { kinds: [motion], video: menu.video, picture: file };
      loaded.current = next;
      setArmed(next);
    }
  }

  function pickEffect(kind: EffectKind) {
    if (menu?.point) {
      const point = menu.point;
      closeMenu();
      void sendEffects([kind], point);
    } else if (menu) {
      const current = loaded.current?.kinds ?? [];
      const selection = current.includes(kind) ? current.filter((entry) => entry !== kind) : [...current, kind];
      const kinds = effectSelection(selection);
      if (selection.length && !kinds) return;
      const next = kinds ? { kinds, video: menu.video } : null;
      loaded.current = next;
      setArmed(next);
      if (selection.length > copies) changeCopies(selection.length);
    }
  }

  function coordinateClick(event: MouseEvent<HTMLElement>) {
    const root = main.current;
    if (!loaded.current || !root || event.detail === 0 || (event.target instanceof Element && event.target.closest("[data-deposit-control]"))) return;
    const point = relativePoint(root, event.target, event.clientX, event.clientY);
    if (!point) return;
    event.preventDefault();
    event.stopPropagation();
    drop(point);
  }

  function dropAtVideoCenter() {
    drop({ zone: "stage", x: 0.5, y: 0.5 });
  }

  function dropAtCenter() {
    const root = main.current;
    if (!root || !loaded.current) return;
    if (loaded.current.video && root.querySelector(".video-effect-target")) {
      dropAtVideoCenter();
      return;
    }
    const x = document.documentElement.clientWidth / 2;
    const y = document.documentElement.clientHeight / 2;
    const point = relativePoint(root, document.elementFromPoint(x, y), x, y);
    if (point) drop(point);
  }

  const quickMedia = [
    quickVideo && { title: "Envoyer la vidéo prête", Icon: FileVideo, media: quickVideo, muted: quickVideo.muted },
    quickImage && { title: "Envoyer l’image prête", Icon: Image, media: quickImage, muted: false },
  ];
  const effectMenu = menu && <div ref={menuRef} role="dialog" aria-label="Palette d’effets" className="effect-menu" data-deposit-control
    onKeyDown={(event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); clearArmed(false); closeMenu(); }
    }}>
    <div className="effect-menu-heading"><b>{menu.video ? "Effets sur la vidéo" : menu.point ? "Effets à cet endroit" : "Choisir les effets"}</b>
      <button className="icon-btn" type="button" aria-label="Fermer la palette" onClick={closeMenu}><X size={17}/></button></div>
    <div className="effect-mode" role="group" aria-label="Visuel de l’effet">
      <button type="button" aria-pressed={!pictureMode} onClick={() => {
        if (pictureMode) { clearArmed(false); setPictureMode(false); }
      }}><Smile size={17}/>Émojis</button>
      <button type="button" aria-pressed={pictureMode} onClick={() => {
        if (!pictureMode) { clearArmed(false); setPictureMode(true); }
      }}><Image size={17}/>Image / GIF</button>
    </div>
    <EffectSlider control="copies" value={copies} minCopies={Math.max(1, selected.length)} onChange={changeCopies}/>
    <EffectSlider control="spread" value={spread} onChange={changeSpread}/>
    {pictureMode && <PictureControls picture={picture} kept={quickImage?.file} here={!!menu.point}
      onChange={next => { clearArmed(false); setPicture(next); }}
      motion={motion} setMotion={kind => { clearArmed(false); setMotion(kind); }} onLaunch={pickPicture}/>}
    {menu.video && <details className="effect-local-settings">
      <summary>Affichage sur mon écran</summary>
      <EffectDisplaySettings video/>
    </details>}
    {!pictureMode && <div className="effect-grid">
      {(Object.keys(roomEffects) as EffectKind[]).map((kind) =>
        <button type="button" key={kind} aria-pressed={menu.point ? undefined : selected.includes(kind)}
          disabled={!menu.point && selected.length >= effectsPerDrop && !selected.includes(kind)}
          onClick={() => pickEffect(kind)}>
          <span aria-hidden="true" style={{ color: roomEffects[kind].color }}>{roomEffects[kind].icon}</span>{roomEffects[kind].label}
        </button>)}
    </div>}
    {!pictureMode && !menu.point && <div className="effect-menu-actions">
      <span>{selected.length}/{effectsPerDrop}</span><span>{selected.length ? "Clique où les déposer." : "Sélectionne un ou plusieurs effets."}</span>
    </div>}
    {menu.point && !menu.dialog && quickMedia.map((choice) => {
      if (!choice) return null;
      const { title, Icon, media, muted } = choice;
      return <button key={title} className="button secondary effect-quick-media" type="button"
        aria-label={title} aria-description={muted ? `${media.label}, sans son` : media.label}
        onClick={() => {
          closeMenu();
          media.sendAt(menu.x, menu.y);
        }}>
        <Icon size={18} aria-hidden="true"/>
        <span><b>{title}</b><small>{media.label}{muted ? " · sans son" : ""}</small></span>
      </button>;
    })}
  </div>;
  return <preferenceContext.Provider value={{ prefs, setPreference, setAppearance, setCursorPng, openEffects, dropAtVideoCenter, armed,
    setEffectLevel: (name, value) => savePreferences({ [name]: value }) }}>
    <div ref={connectSurface} className="site room-surface screen-app" onPointerMove={move} onPointerDownCapture={move}
      onPointerOut={enterNativeFrame}
      onPointerLeave={leaveSurface} onContextMenu={contextualEffects} onClickCapture={coordinateClick}
      style={prefs.showOwnCursorStyle && !renderCursor && prefs.png && nativePng?.source === prefs.png ? { cursor: nativePng.css } : undefined}
      data-cinema={cinema || undefined} data-cinema-hidden={cinema && !cinemaControls || undefined}
      data-effects-loaded={armed ? armed.kinds.length : undefined}>
      {children}
      {code && prefs.effects && <div className="room-signal-layer" aria-hidden="true">
        {effects.map((effect) => <Marker root={main} point={effect} key={effect.id} className="room-effect-marker">
          <VisualEffect effect={effect} images={images} onDecoded={pictureDecoded} {...effectLevels(prefs, effect.zone === "stage")}/>
        </Marker>)}
      </div>}
      {code && prefs.cursors && <div className="room-cursor-layer" aria-hidden="true">
        {cursors.map((cursor) => <Marker root={main} point={cursor} key={cursor.id} className="room-cursor"
          cursorSize={cursor.size ?? (cursor.image ? cursorEdge : defaultCursorSize)}
          trailColor={prefs.cursorEffects && (cursor.animation === "trail" || cursor.animation === "comet")
            ? cursorSkins[cursor.skin ?? defaultAppearance.skin].color : undefined}>
          <CursorGlyph skin={cursor.skin ?? defaultAppearance.skin} animation={prefs.cursorEffects ? cursor.animation ?? "none" : "none"} size={cursor.size}
            imageSrc={cursor.image ? `${cursorImagePath(code)}?${new URLSearchParams({ id: cursor.id, v: cursor.image })}` : undefined}/>
          <b>{cursor.name}</b>
        </Marker>)}
      </div>}
      {(renderCursor || showsLocalCursorEffects(prefs)) && <div className="local-cursor-layer" aria-hidden="true">
        <LocalCursor root={main} renderCursor={renderCursor}
          appearance={{ ...prefs.appearance, animation: showsLocalCursorEffects(prefs) ? prefs.appearance.animation : "none" }}
          size={prefs.appearance.size ?? (prefs.png ? cursorEdge : defaultCursorSize)} imageSrc={renderCursor ? prefs.png : ""}/>
      </div>}
      {armed && <span ref={placementCursor} className="effect-placement-cursor" aria-hidden="true" hidden>
        {armed.picture ? <PicturePreview picture={armed.picture}/> : armed.kinds.map((kind) => <span key={kind}>{roomEffects[kind].icon}</span>)}
      </span>}
      {sendingPicture && !armed && <div role="status" className="effect-deposit-status"><Sparkles size={16}/> Envoi de l’image…</div>}
      {armed && <div className="effect-deposit-status" data-deposit-control>
        <span aria-live="polite"><Sparkles size={18}/> {armed.picture ? "Image prête" : armed.kinds.length === 1 ? "Effet prêt" : `${armed.kinds.length} effets prêts`} · ×{copies}</span>
        <span className="deposit-help">Clique ou touche l’endroit voulu.</span>
        <button className="button secondary" type="button" onClick={dropAtCenter}>Déposer au centre</button>
        <button className="button secondary" type="button" onClick={() => clearArmed(true)}>Annuler</button>
      </div>}
      {effectMenu && (menu?.dialog ? createPortal(effectMenu, menu.dialog) : effectMenu)}
    </div>
  </preferenceContext.Provider>;
}
