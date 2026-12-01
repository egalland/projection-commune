import { createRoom, fail, readInput, sessionToken } from "@/lib/rooms";

export async function POST(request: Request) {
  try {
    const token = sessionToken(request);
    const input = await readInput(request);
    return Response.json(await createRoom(token, input), { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}
