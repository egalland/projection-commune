export type YoutubeChapter = { start: number; title: string };

type VideoDetails = {
  videoId?: string;
  lengthSeconds?: string;
  shortDescription?: string;
  isLive?: boolean;
};

type ChapterMarker = {
  chapterRenderer?: {
    timeRangeStartMillis?: number | string;
    title?: { simpleText?: string; runs?: Array<{ text?: string }> };
  };
};

type MarkerGroup = { key: string; value?: { chapters?: ChapterMarker[] } };
type DecoratedPlayerBar = {
  decoratedPlayerBarRenderer?: {
    playerBar?: { multiMarkersPlayerBarRenderer?: { markersMap?: MarkerGroup[] } };
  };
};

const maxChapters = 150;
const maxWatchPageBytes = 5 * 1024 * 1024;
const timestampLine = new RegExp(
  "^[\\p{P}\\p{S}\\p{M}\\s]*(\\d{1,3}(?::[0-5]\\d){1,2})(?!:?\\d)(?:\\s*[-–—|:.)\\]]\\s*|\\s+)(\\S.*)$",
  "u",
);

function readPageData<T>(html: string, assignment: string): T | undefined {
  const index = html.indexOf(assignment);
  if (index === -1) return;
  const start = index + assignment.length;
  const end = html.indexOf("</script>", start);
  if (end === -1) return;
  try {
    return JSON.parse(html.slice(start, end).replace(/;\s*$/, ""));
  } catch {
    return;
  }
}

function normalizeChapters(chapters: YoutubeChapter[], duration: number) {
  return chapters
    .filter(({ start, title }) => Number.isFinite(start) && start >= 0 && start < duration && title)
    .sort((a, b) => a.start - b.start)
    .filter((chapter, i, sorted) => chapter.start !== sorted[i - 1]?.start)
    .slice(0, maxChapters);
}

function parseMarkers(html: string, duration: number) {
  const data = readPageData<{
    playerOverlays?: { playerOverlayRenderer?: { decoratedPlayerBarRenderer?: DecoratedPlayerBar } };
  }>(html, "var ytInitialData = ");
  const bar = data?.playerOverlays?.playerOverlayRenderer?.decoratedPlayerBarRenderer?.decoratedPlayerBarRenderer;
  const groups = bar?.playerBar?.multiMarkersPlayerBarRenderer?.markersMap ?? [];

  for (const key of ["DESCRIPTION_CHAPTERS", "AUTO_CHAPTERS"]) {
    const markers = groups.find((group) => group.key === key)?.value?.chapters ?? [];
    const chapters = normalizeChapters(markers.map(({ chapterRenderer: chapter }) => ({
      start: Number(chapter?.timeRangeStartMillis ?? NaN) / 1000,
      title: (chapter?.title?.simpleText ?? chapter?.title?.runs?.map(({ text }) => text ?? "").join("") ?? "").trim().slice(0, 200),
    })), duration);
    if (chapters.length && chapters[0].start === 0) return chapters;
  }
  return [];
}

function parseDescription(description: string, duration: number) {
  let chapters: YoutubeChapter[] = [];
  for (const line of description.split(/\r?\n/)) {
    const match = timestampLine.exec(line.trim());
    if (!match) {
      if (line.trim() && chapters.length >= 3) break;
      if (line.trim()) chapters = [];
      continue;
    }

    const [, timestamp, label] = match;
    const start = timestamp.split(":").reduce((seconds, part) => seconds * 60 + Number(part), 0);
    const last = chapters.at(-1);
    if (start === 0) chapters = [{ start, title: label.trim().slice(0, 200) }];
    else if (last && start >= last.start + 10 && start <= duration - 10) {
      chapters.push({ start, title: label.trim().slice(0, 200) });
      if (chapters.length === maxChapters) break;
    }
  }
  return chapters.length >= 3 ? chapters : [];
}

export function extractYoutubeChapters(html: string, id: string): YoutubeChapter[] | null {
  const player = readPageData<{ videoDetails?: VideoDetails }>(html, "var ytInitialPlayerResponse = ");
  const video = player?.videoDetails;
  if (video?.videoId !== id) return null;
  if (video.isLive) return [];

  const duration = Number(video.lengthSeconds) || Infinity;
  const markers = parseMarkers(html, duration);
  return markers.length ? markers : parseDescription(video.shortDescription ?? "", duration);
}

export async function getYoutubeChapters(id: string): Promise<YoutubeChapter[] | null> {
  try {
    const url = new URL("https://www.youtube.com/watch");
    url.searchParams.set("v", id);
    const response = await fetch(url, {
      headers: { Accept: "text/html" },
      redirect: "manual",
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok || !response.body) return null;

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let html = "";
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxWatchPageBytes) {
          await reader.cancel();
          return null;
        }
        html += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
    return extractYoutubeChapters(html + decoder.decode(), id);
  } catch {
    return null;
  }
}
