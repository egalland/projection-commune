import { cancelFilm, filmAccess, finishFilm, putFilmPart, streamFilm } from "@/lib/room-media";
import { fail, readInput, RequestError, sessionToken } from "@/lib/rooms";

type Context = { params: Promise<{ code: string; id: string }> };
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: Context) {
  try {
    const { code, id } = await params;
    return await streamFilm(code, id, request);
  } catch (error) {
    return fail(error);
  }
}

export const HEAD = GET;

export async function PUT(request: Request, { params }: Context) {
  try {
    const { code, id } = await params;
    return Response.json(await putFilmPart(code, id, sessionToken(request), request), { headers });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const { code, id } = await params;
    const token = sessionToken(request);
    const input = await readInput(request, 73728);
    if (input.action === "access") return await filmAccess(code, id, token);
    if (input.action === "finish") return Response.json(await finishFilm(code, id, token, input), { headers });
    throw new RequestError(400, "Action inconnue.");
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const { code, id } = await params;
    await cancelFilm(code, id, sessionToken(request));
    return new Response(null, { status: 204, headers });
  } catch (error) {
    return fail(error);
  }
}
