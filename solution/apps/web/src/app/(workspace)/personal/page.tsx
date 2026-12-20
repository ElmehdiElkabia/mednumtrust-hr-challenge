import { redirect } from "next/navigation";
import { EmployeeDashboard } from "@/components/employee/dashboard";
import { Unavailable } from "@/components/workspace/states";
import { requireWorkspaceSession } from "@/server/auth/workspace-session";
import { getAppContext } from "@/server/context";
import { employeeOverview } from "@/server/services/employee-overview";

export const metadata = { title: "OSIRIS · Mon dossier" };

export default async function PersonalPage() {
  const session = await requireWorkspaceSession();
  if (!session) return <Unavailable />;
  if (session.user.role !== "manager") redirect("/overview");
  const data = await employeeOverview(getAppContext().db, session.user);
  return data ? <EmployeeDashboard firstName={session.user.first_name} data={data} /> : <Unavailable />;
}
