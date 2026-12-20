import { authEndpoint } from "@/server/http/auth-route";

// Demo authentication for the browser UI (OSIRIS_DEMO_MODE=true only).
// Separate from the official jury endpoints POST /chat and POST /feedback.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = authEndpoint("personas");
