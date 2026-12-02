import { directCodec, segmentDuration } from "@/lib/direct-media";

function slot(buffer: SourceBuffer, signal: AbortSignal, operation: () => void) {
  return new Promise<void>((resolve, reject) => {
    function cleanup() {
      buffer.removeEventListener("updateend", done);
      buffer.removeEventListener("error", failure);
      signal.removeEventListener("abort", stop);
    }
    function done() { cleanup(); resolve(); }
    function failure() { cleanup(); reject(new Error("Le navigateur ne peut pas décoder ce passage.")); }
    function stop() { cleanup(); reject(new DOMException("Partage arrêté", "AbortError")); }
    if (signal.aborted) { stop(); return; }
    buffer.addEventListener("updateend", done, { once: true });
    buffer.addEventListener("error", failure, { once: true });
    signal.addEventListener("abort", stop, { once: true });
    try { operation(); }
    catch (error) { cleanup(); reject(error); }
  });
}

export function startDirectBuffer(
  source: MediaSource, duration: number, audio: boolean, getSegment: (index: number) => Promise<ArrayBuffer>,
  position: () => number, onError: (message: string) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const mime = audio ? directCodec.replace(/"$/, ', mp4a.40.2"') : directCodec;

  async function fill() {
    try {
      if (!MediaSource.isTypeSupported(mime)) throw new Error("Ce navigateur ne prend pas en charge les vidéos du partage direct.");
      const buffer = source.addSourceBuffer(mime);
      source.duration = duration;
      const loaded = new Set<number>();
      const last = Math.ceil(duration / segmentDuration) - 1;
      while (!signal.aborted) {
        const target = Math.min(last, Math.max(0, Math.floor(position() / segmentDuration)));
        for (const index of loaded) {
          if (Math.abs(index - target) < 12) continue;
          await slot(buffer, signal, () => buffer.remove(index * segmentDuration, Math.min(duration, (index + 1) * segmentDuration)));
          loaded.delete(index);
        }
        const needed = [target, target + 1, target + 2, target + 3].find((index) => index <= last && !loaded.has(index));
        if (needed === undefined) {
          if (target === last && source.readyState === "open" && !buffer.updating) source.endOfStream();
          await new Promise((resolve) => setTimeout(resolve, 200));
          continue;
        }
        const data = await getSegment(needed);
        if (signal.aborted) return;
        // A seek during a transfer gives the new vicinity priority.
        if (Math.abs(Math.floor(position() / segmentDuration) - needed) > 5) continue;
        await slot(buffer, signal, () => {
          const start = needed * segmentDuration;
          buffer.appendWindowStart = 0;
          buffer.appendWindowEnd = Math.min(duration, start + segmentDuration);
          buffer.appendWindowStart = start;
          buffer.timestampOffset = start;
          buffer.appendBuffer(data);
        });
        loaded.add(needed);
      }
    } catch (error) {
      if (!signal.aborted) onError(error instanceof Error ? error.message : "Le partage direct s’est interrompu.");
    }
  }

  function open() { void fill(); }
  source.addEventListener("sourceopen", open, { once: true });
  return () => { controller.abort(); source.removeEventListener("sourceopen", open); };
}
