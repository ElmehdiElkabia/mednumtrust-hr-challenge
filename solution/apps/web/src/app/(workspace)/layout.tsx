import type { ReactNode } from "react";
import { Workspace } from "@/components/workspace/workspace";
import { Unavailable } from "@/components/workspace/states";
import { requireWorkspaceSession } from "@/server/auth/workspace-session";

// Demo mode and the cookie are runtime inputs, including in prebuilt Docker images.
export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const session = await requireWorkspaceSession();
  if (!session) return <Unavailable />;
  return (
    <Workspace user={session.user} expiresAt={session.expiresAt.getTime()}>
      {children}
    </Workspace>
  );
}
