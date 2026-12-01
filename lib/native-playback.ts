export type PlayerSample = { time: number; at: number; mode: number; rate: number };
export type NativeSeek = { at: number };
export type NativeMode = { mode: number; at: number; afterBuffering: boolean };

export function detectNativeSeek(previous: PlayerSample | null, sample: PlayerSample, drift: number) {
  if (!previous || Math.abs(drift) < 0.43) return false;
  const elapsed = (sample.at - previous.at) / 1000;
  if (elapsed <= 0 || elapsed > 0.7 || ![1, 2, 3, 5].includes(previous.mode) || ![1, 2, 3].includes(sample.mode)) return false;
  const delta = sample.time - previous.time;
  if (delta < -0.36) return true;
  const moving = previous.mode === 1 || sample.mode === 1;
  return delta > (moving ? elapsed * Math.max(previous.rate, sample.rate) + 0.47 : 0.38);
}

export function settleNativeSeek(candidate: NativeSeek, sample: PlayerSample) {
  if (sample.at - candidate.at > 2400) return "expired";
  if (sample.at - candidate.at < 145 || (sample.mode !== 1 && sample.mode !== 2)) return "pending";
  return "ready";
}

export function settledNativeMode(event: NativeMode | null, sample: PlayerSample, playing: boolean) {
  if (!event || event.mode !== sample.mode || (sample.mode !== 1 && sample.mode !== 2) || (sample.mode === 1) === playing) return false;
  const age = sample.at - event.at;
  return age >= (event.afterBuffering && sample.mode === 2 ? 600 : 230) && age < 2400;
}
