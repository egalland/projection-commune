import type { EffectKind } from "@/lib/room-signals";

export const effectIntensity = {
  low: { label: "Discrète", count: .55, size: .82, glow: 4 },
  normal: { label: "Normale", count: 1, size: 1, glow: 9 },
  high: { label: "Forte", count: 1.5, size: 1.18, glow: 16 },
};

export const effectRange = {
  low: { label: "Courte", scale: .66 },
  normal: { label: "Normale", scale: 1 },
  high: { label: "Large", scale: 1.45 },
};

export type EffectLevel = keyof typeof effectIntensity;

export function readEffectLevel(value: unknown): EffectLevel {
  return value === "low" || value === "high" ? value : "normal";
}

export const effectVisuals: Record<EffectKind, { size: number; reach: number; duration: number }> = {
  spark: { size: 31, reach: 94, duration: 1480 },
  hearts: { size: 34, reach: 88, duration: 1600 },
  confetti: { size: 29, reach: 105, duration: 1580 },
  stars: { size: 36, reach: 99, duration: 1640 },
  lightning: { size: 40, reach: 116, duration: 1280 },
  snow: { size: 30, reach: 77, duration: 1830 },
  fire: { size: 36, reach: 95, duration: 1660 },
  bubbles: { size: 35, reach: 85, duration: 1770 },
  petals: { size: 33, reach: 83, duration: 1800 },
  rings: { size: 40, reach: 95, duration: 1690 },
  notes: { size: 34, reach: 91, duration: 1710 },
  fireworks: { size: 39, reach: 121, duration: 1780 },
  meteors: { size: 34, reach: 118, duration: 1650 },
  aurora: { size: 39, reach: 117, duration: 2010 },
  prism: { size: 29, reach: 120, duration: 1840 },
  butterflies: { size: 30, reach: 105, duration: 1950 },
  vortex: { size: 31, reach: 105, duration: 1930 },
  supernova: { size: 37, reach: 145, duration: 1850 },
};

export function effectParticle(kind: EffectKind, particle: number, layer: number, count = 0) {
  const { reach } = effectVisuals[kind];
  const angle = particle * (Math.PI * (3 - Math.sqrt(5))) + layer * .63;
  const distance = count > 32 ? reach * Math.sqrt((particle + 1) / 18) + layer * 10
    : reach * (.72 + (particle % 7) * .12) + layer * 10;
  const x = Math.cos(angle) * distance;
  const y = Math.sin(angle) * distance;
  if (kind === "meteors") return { x: x * .55 + 85, y: y * .50 + 95 };
  if (kind === "aurora") return { x: x * 1.35, y: y * .38 - 42 };
  return { x, y };
}

export function effectParticles(kind: EffectKind) {
  if (kind === "supernova") return 32;
  if (kind === "prism" || kind === "vortex") return 26;
  if (kind === "fireworks" || kind === "confetti") return 24;
  if (kind === "rings" || kind === "lightning") return 10;
  return 17;
}

export const trailSegments = 16;
export const trailDuration = 1950;
export const cursorFollowDuration = 165;

export function trailSegment(from: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 3 || distance > 300) return null;
  const length = Math.min(210, distance);
  return {
    x: to.x - dx * length / distance,
    y: to.y - dy * length / distance,
    angle: Math.atan2(dy, dx),
    length,
  };
}
