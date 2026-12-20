import { handleOfficial } from "@/server/http/official-route";

// Mandatory jury endpoint (README §4). Not a UI page: the future chat UI lives at /assistant.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleOfficial(request, async (ctx, body, req) => ({ status: 200, body: await ctx.chat.handle(body, req) }));
}
