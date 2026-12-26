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

// Distances are percentages of each viewport axis. Area stays uniform as density changes.
const goldenAngle = Math.PI * (3 - Math.sqrt(5));
function scatter(index: number, count: number, radius: number, rotation: number) {
  const angle = index * (count < 6 ? 2 * Math.PI / count : goldenAngle) + rotation;
  const distance = radius * (count < 6 ? .76 : Math.sqrt((index + .5) / count));
  return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance };
}

export function effectParticle(kind: EffectKind, particle: number, layer: number, count: number) {
  const { x, y } = scatter(particle, count, effectVisuals[kind].reach * .54, layer * 1.13 + .22);
  if (kind === "meteors") return { x: x * .58 + 28, y: y * .54 + 32 };
  if (kind === "aurora") return { x: x * 1.12, y: y * .42 - 12 };
  return { x, y };
}

export function pictureParticle(kind: EffectKind, index: number, count: number) {
  const { x, y } = scatter(index, count, count === 1 ? 0 : 70, .22);
  const drift = count === 1 ? 0 : kind === "snow" ? 22 : kind === "bubbles" ? -22 : 0;
  return {
    x, y: y + drift, midX: kind === "vortex" ? -y * .65 : x * .73,
    midY: kind === "vortex" ? x * .65 : y * .73 + drift * .42,
  };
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
