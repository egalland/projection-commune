import { roomDrawingGame } from "@/lib/drawing-game-server";
import { fail, readInput, sessionToken } from "@/lib/rooms";

type Context = { params: Promise<{ code: string }> };
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const snapshot = await roomDrawingGame(code, sessionToken(request));
    if (new URL(request.url).searchParams.get("since") === String(snapshot.revision)) {
      return new Response(null, { status: 204, headers });
    }
    return Response.json(snapshot, { headers });
  } catch (error) { return fail(error); }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const snapshot = await roomDrawingGame(code, sessionToken(request), await readInput(request, 8192));
    return Response.json(snapshot, { headers });
  } catch (error) { return fail(error); }
}
