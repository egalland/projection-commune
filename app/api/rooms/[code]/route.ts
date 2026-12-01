import { fail, getRoom, publishCursor, readInput, sessionToken, updateRoom } from "@/lib/rooms";

type Context = { params: Promise<{ code: string }> };
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    return Response.json(await getRoom(code, sessionToken(request)), { headers });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const input = await readInput(request);
    const token = sessionToken(request);
    if (input.action === "cursor") {
      await publishCursor(code, token, input);
      return new Response(null, { status: 204, headers });
    }
    return Response.json(await updateRoom(code, token, input), { headers });
  } catch (error) {
    return fail(error);
  }
}
