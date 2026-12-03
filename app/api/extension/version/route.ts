import manifest from "@/extension/manifest.json";

export function GET() {
  return Response.json({ version: manifest.version }, { headers: { "Cache-Control": "no-store" } });
}
