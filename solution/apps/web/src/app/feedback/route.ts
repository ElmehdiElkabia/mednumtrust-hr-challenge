import { handleOfficial } from "@/server/http/official-route";

// Mandatory jury endpoint (README §4).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleOfficial(request, async (ctx, body, req) => ctx.feedback.handle(body, req));
}
