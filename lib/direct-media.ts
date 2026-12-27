export const segmentDuration = 4;
export const directIdPattern = /^[a-f0-9]{32}$/;
export const maxDirectSegment = 5 * 1024 ** 2;
export function directCodec(quality: 1080 | undefined, audio: boolean) {
  const picture = quality === 1080 ? "avc1.42C028" : "avc1.42C01F";
  return 'video/mp4; codecs="' + picture + (audio ? ", mp4a.40.2" : "") + '"';
}

export type DirectAudio = { id: number; label: string; default: boolean };
export type DirectFile = {
  id: string; name: string; size: number; duration: number; audio: boolean;
  audioTracks?: DirectAudio[]; subtitles?: string[]; bitmapSubtitles?: number[]; quality?: 1080; hdrToSdr?: boolean;
};
export type DirectSignal = { id: number; sender: string; type: "offer" | "answer"; sdp: string };
export type DirectInbox = { self: string; signals: DirectSignal[] };

export function directPath(code: string) {
  return `/api/rooms/${code}/direct`;
}
