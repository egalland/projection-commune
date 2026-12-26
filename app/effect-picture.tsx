"use client";

import { ImagePlus, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { memo, useEffect, useEffectEvent, useRef, useState, type CSSProperties } from "react";
import { effectImageHeight } from "@/lib/effect-image";
import { maxEffectCopies, maxEffectSpread, minEffectSpread, type EffectKind } from "@/lib/room-signals";
import { preparePicture, type EffectImages, type PreparedPicture } from "./effect-images";
import { effectRange, pictureParticle, type EffectLevel } from "./signal-visuals";

export function EffectSlider({ control, value, minCopies = 1, onChange }: {
  control: "copies" | "spread"; value: number; minCopies?: number; onChange(n: number): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const spread = control === "spread";
  const id = spread ? "effect-spread" : "effect-number";
  const min = spread ? minEffectSpread : minCopies;
  const max = spread ? maxEffectSpread : maxEffectCopies;
  const unit = spread ? " %" : "";
  return <div className="effect-quantity">
    <label htmlFor={id}>{spread ? "Dispersion" : "Quantité"}<small>{min} à {max}{unit}</small></label>
    <input type="range" min={min} max={max} value={value}
      aria-label={spread ? "Régler la dispersion" : "Régler la quantité"} aria-valuetext={value + unit}
      onChange={event => { setDraft(null); onChange(event.currentTarget.valueAsNumber); }}/>
    <input id={id} type="number" min={min} max={max} inputMode="numeric"
      value={draft ?? value} onFocus={event => event.currentTarget.select()}
      onChange={event => {
        const { value, valueAsNumber } = event.currentTarget;
        setDraft(value);
        if (value) onChange(Math.min(max, Math.max(min, Math.round(valueAsNumber))));
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }}/>
  </div>;
}

export function PicturePreview({ picture }: { picture: PreparedPicture }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(picture.blob);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [picture]);
  return src ? <img src={src} alt="" draggable={false}/> : null;
}

const motions = { spark: "Éclat", snow: "Pluie", bubbles: "Envol", vortex: "Tourbillon" } as const;

export function PictureControls({ picture, kept, onChange, motion, setMotion, onLaunch, here }: {
  picture: PreparedPicture | null; kept?: File; onChange(picture: PreparedPicture | null): void;
  motion: EffectKind; setMotion(kind: EffectKind): void; onLaunch(picture: PreparedPicture): void; here: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const version = useRef(0);
  useEffect(() => () => { version.current++; }, []);

  async function choose(file?: File) {
    if (!file || busy) return;
    const request = ++version.current;
    setError("");
    setBusy(true);
    try {
      const prepared = await preparePicture(file);
      if (request === version.current) onChange(prepared);
    } catch (reason) {
      if (request === version.current) setError(reason instanceof Error ? reason.message : "Ce fichier est illisible.");
    } finally { if (request === version.current) setBusy(false); }
  }

  const receivePaste = useEffectEvent((file: File) => void choose(file));
  useEffect(() => {
    function paste(event: ClipboardEvent) {
      if (event.defaultPrevented || !event.clipboardData || !(event.target instanceof Element && event.target.closest(".effect-menu"))) return;
      const file = Array.from(event.clipboardData.files).find(file => file.type.startsWith("image/"));
      if (file) { event.preventDefault(); receivePaste(file); }
    }
    window.addEventListener("paste", paste, true);
    return () => window.removeEventListener("paste", paste, true);
  }, []);

  return <div className="effect-picture-controls" aria-busy={busy}>
    <input type="file" ref={picker} hidden aria-label="Fichier de l’effet" accept="image/png,image/jpeg,image/webp,image/gif,image/avif,.gif"
      onChange={event => { void choose(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }}/>
    {picture ? <div className="effect-picture-preview">
      <PicturePreview picture={picture}/>
      <div><b>{picture.name}</b><small>{Math.round(picture.aspect * effectImageHeight)} × {effectImageHeight} px</small></div>
      <button type="button" className="icon-btn" disabled={busy} aria-label="Remplacer l’image" title="Remplacer" onClick={() => picker.current?.click()}><RefreshCw size={17}/></button>
      <button type="button" className="icon-btn" disabled={busy} aria-label="Retirer l’image" title="Retirer" onClick={() => { setError(""); onChange(null); }}><Trash2 size={17}/></button>
    </div> : <button type="button" className="effect-picture-choose" disabled={busy} onClick={() => picker.current?.click()}>
      <ImagePlus size={25}/><b>Choisir une image ou un GIF</b>
      <small>Images jusqu’à 25 Mo · GIF jusqu’à 12 Mo</small>
    </button>}
    {kept && !picture && <button type="button" className="button secondary" disabled={busy} onClick={() => void choose(kept)}>Utiliser l’image prête du calque</button>}
    {busy && <small role="status">Préparation de l’image…</small>}
    {error && <small role="alert">{error}</small>}
    {picture && <>
      <label className="effect-motion">Animation
        <select value={motion} onChange={event => setMotion(event.target.value as EffectKind)}>
          {Object.entries(motions).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select>
      </label>
      <button type="button" className="button primary" disabled={busy} onClick={() => onLaunch(picture)}>
        <Sparkles size={17}/>{here ? "Lancer ici" : "Choisir l’emplacement"}
      </button>
    </>}
    {!picture && <small>Hauteur de {effectImageHeight} px · Proportions conservées</small>}
  </div>;
}

type BurstProps = {
  images: EffectImages; id: string; copies: number; kind: EffectKind; age: number; range: EffectLevel; spread: number;
  intensity: EffectLevel; eventId: string; onDecoded(eventId: string): void;
};

// All particles reference the same decoded resource. Only transform and opacity animate.
export const PictureBurst = memo(function PictureBurst({ images, id, copies, kind, age, range, spread, intensity, eventId, onDecoded }: BurstProps) {
  const [source, setSource] = useState<{ url: string; aspect: number } | null>(null);
  useEffect(() => {
    let active = true;
    let url = "";
    async function load() {
      const { blob, aspect } = await images.get(id);
      if (!active) return;
      url = URL.createObjectURL(blob);
      const image = new Image();
      image.src = url;
      await image.decode();
      if (active) setSource({ url, aspect });
    }
    void load().catch(() => {}).finally(() => { if (active) onDecoded(eventId); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [images, id, eventId, onDecoded]);
  if (!source) return null;
  const width = effectImageHeight * source.aspect;
  const reach = effectRange[range].scale * spread / 100;
  return <span className="visual-effect picture-burst" data-effect-kind={kind} data-effect-intensity={intensity} data-copies={copies}
    data-spread={spread} style={{ "--effect-color": "#ccbcff", "--effect-reach": reach, "--burst-age": `${-age}ms`, "--picture-width": `${width}px`,
      "--picture-height": `${effectImageHeight}px` } as CSSProperties}>
    {Array.from({ length: copies }, (_, i) => {
      const { x, y, midX, midY } = pictureParticle(kind, i, copies);
      // Interleave depth so the outer copies don't cover every inner ring.
      return <img key={i} src={source.url} alt="" draggable={false} style={{
        "--dx": `${x}vw`, "--dy": `${y}vh`, "--mid-x": `${midX}vw`, "--mid-y": `${midY}vh`,
        zIndex: (i * 43) % 97, animationDelay: `${(i % 7) * 35 - age}ms`,
      } as CSSProperties}/>;
    })}
  </span>;
});
