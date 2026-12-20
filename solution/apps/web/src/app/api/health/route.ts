// Liveness: the Next.js process is up. No dependency checks, no internals.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json({ status: "ok", service: "osiris-web" }, { headers: { "cache-control": "no-store" } });
}
