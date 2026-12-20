import { EmployeeDashboard } from "@/components/employee/dashboard";
import { TeamDashboard } from "@/components/manager/dashboard";
import { managerOverview } from "@/server/services/manager-overview";
import { HrDashboard } from "@/components/hr/dashboard";
import { hrOverview } from "@/server/services/hr-overview";
import { Unavailable } from "@/components/workspace/states";
import { requireWorkspaceSession } from "@/server/auth/workspace-session";
import { getAppContext } from "@/server/context";
import { employeeOverview } from "@/server/services/employee-overview";

export const metadata = { title: "OSIRIS · MedNumTrust" };

export default async function OverviewPage({ searchParams }: PageProps<"/overview">) {
  const session = await requireWorkspaceSession();
  if (!session) return <Unavailable />;
  if (session.user.role === "manager") {
    const { week } = await searchParams;
    const data = await managerOverview(getAppContext().db, session.user, week);
    return data ? (
      <TeamDashboard
        key={session.user.employee_id + "-" + data.week.days[0]}
        data={data}
        firstName={session.user.first_name}
        department={session.user.department}
      />
    ) : (
      <Unavailable />
    );
  }
  if (session.user.role === "hr_admin") {
    const data = await hrOverview(getAppContext().db, session.user);
    return data ? <HrDashboard data={data} /> : <Unavailable />;
  }
  const data = await employeeOverview(getAppContext().db, session.user);
  if (!data) return <Unavailable />;
  return <EmployeeDashboard firstName={session.user.first_name} data={data} />;
}
