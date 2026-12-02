import { fail, readInput, sessionToken } from "@/lib/rooms";
import { getSignals, postSignal } from "@/lib/signals-server";
import { legacyRoomSignals } from "@/lib/room-signals";

type Context = { params: Promise<{ code: string }> };
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const search = new URL(request.url).searchParams;
    const signals = await getSignals(code, sessionToken(request), search.get("c") === "1", search.get("e") === "1");
    const version = search.get("visuals");
    return signals ? Response.json(version === "3" ? signals : legacyRoomSignals(signals, version), { headers }) :
      Response.json({ error: "Rejoins le salon pour continuer." }, { status: 403, headers });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    return await postSignal(code, sessionToken(request), await readInput(request), headers);
  } catch (error) {
    return fail(error);
  }
}
