import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getAppContext } from "@/server/context";
import { AuthError, createAuthService } from "@/server/services/auth-service";
import { SESSION_COOKIE } from "./session-cookie";

// Layouts can survive navigation. Each protected page checks the same request-scoped
// result before reading any data, even when Next.js skips rendering the layout.
export const requireWorkspaceSession = cache(async () => {
  if (process.env.OSIRIS_DEMO_MODE !== "true") redirect("/login");
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) redirect("/login");

  try {
    return await createAuthService(getAppContext()).currentUser(token);
  } catch (error) {
    if (error instanceof AuthError && error.code === "unauthenticated") redirect("/login");
    // Configuration and database failures must never expose a fallback persona.
    return null;
  }
});
