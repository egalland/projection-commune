import { getYoutubeChapters } from "@/lib/youtube-chapters";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  if (!/^[\w-]{11}$/.test(id)) {
    return Response.json({ chapters: [] }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const chapters = await getYoutubeChapters(id);
  const cacheControl = chapters?.length
    ? "public, max-age=3600"
    : chapters
      ? "public, max-age=300"
      : "no-store";
  return Response.json({ chapters: chapters ?? [] }, { headers: { "Cache-Control": cacheControl } });
}
