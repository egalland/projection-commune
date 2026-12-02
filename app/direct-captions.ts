type Cue = { start: number; end: number; text: string };

function seconds(value: string) {
  const parsed = /^(?:(\d+):)?([0-5]\d):([0-5]\d)\.(\d{3})$/.exec(value);
  if (!parsed) return NaN;
  return Number(parsed[1] || 0) * 3600 + Number(parsed[2]) * 60 + Number(parsed[3]) + Number(parsed[4]) / 1000;
}

export function readDirectCaptions(data: ArrayBuffer): Cue[] {
  const text = new TextDecoder().decode(data).replace(/\r\n?/g, "\n");
  if (!/^WEBVTT(?:[ \t][^\n]*)?\n/.test(text)) throw new Error("Ce sous-titre n’a pas pu être lu.");
  return text.split(/\n[ \t]*\n+/).slice(1).flatMap((block) => {
    const lines = block.split("\n");
    if (/^(?:NOTE|STYLE|REGION)(?:$|[ \t])/.test(lines[0])) return [];
    const timing = lines[0]?.includes("-->") ? 0 : 1;
    const match = /^(\S+)[ \t]+-->[ \t]+(\S+)/.exec(lines[timing] ?? "");
    if (!match) return [];
    const start = seconds(match[1]);
    const end = seconds(match[2]);
    const caption = lines.slice(timing + 1).join("\n").trim();
    return Number.isFinite(start) && Number.isFinite(end) && end > start && caption ? [{ start, end, text: caption }] : [];
  });
}

export function replaceCaptionCues(track: TextTrack, captions: Cue[]) {
  track.mode = "hidden";
  for (const previous of Array.from(track.cues ?? [])) track.removeCue(previous);
  for (const caption of captions) track.addCue(new VTTCue(caption.start, caption.end, caption.text));
  track.mode = "showing";
}
