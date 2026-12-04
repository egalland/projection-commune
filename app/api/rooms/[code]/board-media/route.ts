import { startBoardAsset } from "@/lib/room-board-assets";
import { fail, readInput, sessionToken } from "@/lib/rooms";

type Context = { params: Promise<{ code: string }> };
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const token = sessionToken(request);
    return Response.json(await startBoardAsset(code, token, await readInput(request)), { headers });
  } catch (error) { return fail(error); }
}
