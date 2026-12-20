import "server-only";
import { sql } from "drizzle-orm";
import { REFERENCE_DATE } from "@/server/contracts/validators";
import type { Database } from "@/server/db/client";
import { checkEmployee } from "@/server/repositories/identity-repository";
import type { SafeUser } from "./auth-service";

type Snapshot = { date: string; count: number };
type Workforce = { active: number; onLeave: number; departures: number };
type Recruitment = { postings: number; vacancies: number; filled: number; days: number | null };
export type Distribution = { name: string; count: number };
type Site = Distribution & { city: string; country: string };

export function turnover(departures: number, opening?: number) {
  return opening ? (100 * departures) / opening : null;
}

export async function hrOverview(db: Database, user: SafeUser) {
  if (user.role !== "hr_admin" || user.persona !== "hr_admin") return null;
  const date = REFERENCE_DATE;
  const yearStart = date.slice(0, 4) + "-01-01";
  return db.transaction(
    async (tx) => {
      if ((await checkEmployee(tx, user.employee_id, "hr_admin")) !== "active") return null;

      // R1 and R7. Count everyone still employed, including staff on leave.
      const {
        rows: [workforce],
      } = await tx.execute<Workforce>(sql`
      SELECT count(*) FILTER (WHERE termination_date IS NULL)::int AS active,
        count(*) FILTER (WHERE termination_date IS NULL AND status = 'on_leave')::int AS "onLeave",
        count(*) FILTER (WHERE termination_date BETWEEN ${yearStart}::date AND ${date}::date)::int AS departures
      FROM secure.employees`);

      // R2 includes former staff on dates when they were still employed.
      const { rows: history } = await tx.execute<Snapshot>(sql`
      WITH months AS (
        SELECT generate_series(${yearStart}::timestamp, ${date}::timestamp, interval '1 month')::date AS day
      )
      SELECT to_char(m.day, 'YYYY-MM-DD') AS date, count(e.hire_date)::int AS count
      FROM months m LEFT JOIN secure.employees e ON e.hire_date <= m.day
        AND (e.termination_date IS NULL OR e.termination_date > m.day)
      WHERE EXISTS (SELECT 1 FROM secure.employees)
      GROUP BY m.day ORDER BY m.day`);

      const { rows: departments } = await tx.execute<Distribution>(sql`
      SELECT d.name, count(e.department_id)::int AS count
      FROM secure.departments d LEFT JOIN secure.employees e
        ON e.department_id = d.department_id AND e.termination_date IS NULL
      GROUP BY d.department_id, d.name ORDER BY count DESC, d.name, d.department_id`);
      const { rows: sites } = await tx.execute<Site>(sql`
      SELECT s.name, s.city, s.country, count(e.site_id)::int AS count
      FROM secure.sites s LEFT JOIN secure.employees e
        ON e.site_id = s.site_id AND e.termination_date IS NULL
      GROUP BY s.site_id, s.name, s.city, s.country ORDER BY s.site_id`);

      // R13. A single posting may have several vacancies. Only filled postings
      // closed during the reporting period contribute to mean time to fill.
      const {
        rows: [recruitment],
      } = await tx.execute<Recruitment>(sql`
      WITH jobs AS (
        SELECT headcount, close_date - open_date AS days,
          status = 'open' AS pending,
          status = 'filled' AND close_date BETWEEN ${yearStart}::date AND ${date}::date AS filled
        FROM secure.job_postings WHERE open_date <= ${date}::date
      )
      SELECT count(*) FILTER (WHERE pending)::int AS postings,
        coalesce(sum(headcount) FILTER (WHERE pending), 0)::int AS vacancies,
        count(*) FILTER (WHERE filled)::int AS filled,
        (avg(days) FILTER (WHERE filled))::float8 AS days
      FROM jobs HAVING count(*) > 0`);
      if (!workforce) return null;
      const opening = history.find((month) => month.date === yearStart)?.count;
      return {
        date,
        yearStart,
        workforce,
        history,
        sites,
        departments,
        turnover: turnover(workforce.departures, opening),
        recruitment: recruitment ?? null,
      };
    },
    { accessMode: "read only", isolationLevel: "repeatable read" },
  );
}

export type HrOverview = NonNullable<Awaited<ReturnType<typeof hrOverview>>>;
