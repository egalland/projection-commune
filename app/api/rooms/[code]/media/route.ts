import { startFilm } from "@/lib/room-media";
import { fail, readInput, sessionToken } from "@/lib/rooms";

type Context = { params: Promise<{ code: string }> };

export async function POST(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    return Response.json(await startFilm(code, sessionToken(request), await readInput(request)), { status: 201 });
  } catch (error) {
    return fail(error);
  }
}
