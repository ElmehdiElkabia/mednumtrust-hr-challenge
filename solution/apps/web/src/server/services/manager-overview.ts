import "server-only";
import { sql } from "drizzle-orm";
import { REFERENCE_DATE } from "@/server/contracts/validators";
import type { Database } from "@/server/db/client";
import { checkEmployee } from "@/server/repositories/identity-repository";
import type { SafeUser } from "./auth-service";

function shift(date: string, days: number) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

export function workWeek(input: unknown) {
  const date =
    typeof input === "string" &&
    /^[1-9]\d{3}-\d{2}-\d{2}$/.test(input) &&
    Number.isFinite(Date.parse(input)) &&
    shift(input, 0) === input
      ? input
      : REFERENCE_DATE;
  const monday = shift(date, -((new Date(date).getUTCDay() + 6) % 7));
  return {
    days: Array.from({ length: 5 }, (_, i) => shift(monday, i)),
    previous: shift(monday, -7),
    next: shift(monday, 7),
  };
}

type TeamRow = {
  name: string;
  job: string | null;
  site: string | null;
  absent: string[];
  sessions: string[];
  completed: number;
  total: number;
};

export type Availability = "away" | "training" | "available";
function status(row: TeamRow, date: string): Availability {
  if (row.absent.includes(date)) return "away";
  return row.sessions.includes(date) ? "training" : "available";
}

export function teamSchedule(rows: TeamRow[], week: ReturnType<typeof workWeek>) {
  const members = rows.map((row) => ({
    name: row.name,
    job: row.job,
    site: row.site,
    completed: row.completed,
    total: row.total,
    days: week.days.map((day) => status(row, day)),
  }));
  // Apply the five-person rule to the population behind each statistic.
  // Named reports remain visible to their own manager under the separate R12 grant.
  const eligible = rows.filter((row) => row.total > 0);
  const completed = eligible.reduce((sum, row) => sum + row.completed, 0);
  const total = eligible.reduce((sum, row) => sum + row.total, 0);
  const training = eligible.length >= 5 ? { completed, total, percent: Math.round((100 * completed) / total) } : null;
  const summary =
    rows.length >= 5
      ? {
          size: rows.length,
          available: rows.filter((row) => status(row, REFERENCE_DATE) === "available").length,
          coverage: week.days.map((date, index) => ({
            date,
            index,
            count: members.filter((person) => person.days[index] === "available").length,
          })),
        }
      : null;
  return { date: REFERENCE_DATE, week, members, summary, training };
}

export type ManagerOverview = ReturnType<typeof teamSchedule>;
export type Member = ManagerOverview["members"][number];

export async function managerOverview(db: Database, user: SafeUser, input: unknown) {
  if (user.role !== "manager" || user.persona !== "manager") return null;
  const week = workWeek(input);
  return db.transaction(
    async (tx) => {
      const manager = user.employee_id;
      if ((await checkEmployee(tx, manager, "manager")) !== "active") return null;
      // R1/R12. The secure views also permit indirect reports. Narrow to current
      // direct reports before joining anything, and project only calendar-day flags.
      const { rows } = await tx.execute<TeamRow>(sql`
      WITH team AS MATERIALIZED (
        SELECT e.employee_id, e.first_name, e.last_name, e.position_id, e.site_id,
               e.status = 'on_leave' AS away_today
        FROM secure.employees e
        WHERE e.manager_id = ${manager} AND e.employee_id <> ${manager}
          AND e.termination_date IS NULL
      ), days(day) AS (
        SELECT ${week.days[0]}::date + generate_series(0, 4)
        UNION SELECT ${REFERENCE_DATE}::date
      )
      SELECT concat_ws(' ', m.first_name, m.last_name) AS name, p.title AS job, s.name AS site,
        ARRAY(
          SELECT to_char(day, 'YYYY-MM-DD') FROM days
          WHERE (m.away_today AND day = ${REFERENCE_DATE}::date) OR EXISTS (
            SELECT 1 FROM secure.leave_requests l
            WHERE l.employee_id = m.employee_id AND l.status = 'approved'
              AND day BETWEEN l.start_date AND l.end_date
          )
        ) AS absent,
        courses.sessions, courses.completed, courses.total
      FROM team m
      LEFT JOIN secure.job_positions p ON p.position_id = m.position_id
      LEFT JOIN secure.sites s ON s.site_id = m.site_id
      CROSS JOIN LATERAL (
        SELECT COALESCE(array_agg(to_char(t.session_date, 'YYYY-MM-DD'))
                 FILTER (WHERE t.status IN ('enrolled', 'completed') AND t.session_date IN (SELECT day FROM days)),
                 ARRAY[]::text[]) AS sessions,
               count(*) FILTER (WHERE t.status = 'completed' AND t.session_date <= ${REFERENCE_DATE}::date)::int AS completed,
               count(*) FILTER (WHERE t.session_date <= ${REFERENCE_DATE}::date)::int AS total
        FROM secure.training_enrollments t
        WHERE t.employee_id = m.employee_id AND t.status <> 'cancelled'
      ) courses
      ORDER BY m.last_name, m.first_name, m.employee_id`);
      return teamSchedule(rows, week);
    },
    { accessMode: "read only", isolationLevel: "repeatable read" },
  );
}
