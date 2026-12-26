import { downloadEffectImage, uploadEffectImage } from "@/lib/effect-image-server";
import { fail, sessionToken } from "@/lib/rooms";

type Context = { params: Promise<{ code: string }> };

export async function PUT(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    const result = await uploadEffectImage(code, sessionToken(request), request);
    return Response.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return fail(error); }
}

export async function GET(request: Request, { params }: Context) {
  try {
    const { code } = await params;
    return await downloadEffectImage(code, sessionToken(request), new URL(request.url).searchParams.get("id") || "");
  } catch (error) { return fail(error); }
}
