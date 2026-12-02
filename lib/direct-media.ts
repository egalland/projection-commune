export const segmentDuration = 4;
export const directIdPattern = /^[a-f0-9]{32}$/;
export const maxDirectSegment = 3 * 1024 ** 2;
export const directCodec = 'video/mp4; codecs="avc1.42C01F"';

export type DirectAudio = { id: number; label: string; default: boolean };
export type DirectFile = {
  id: string; name: string; size: number; duration: number; audio: boolean;
  audioTracks?: DirectAudio[]; subtitles?: string[];
};
export type DirectSignal = { id: number; sender: string; type: "offer" | "answer"; sdp: string };
export type DirectInbox = { self: string; signals: DirectSignal[] };

export function directPath(code: string) {
  return `/api/rooms/${code}/direct`;
}
