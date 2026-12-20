import "server-only";
import { sql } from "drizzle-orm";
import { REFERENCE_DATE } from "@/server/contracts/validators";
import type { Database, DbExecutor } from "@/server/db/client";
import { checkEmployee } from "@/server/repositories/identity-repository";
import type { SafeUser } from "./auth-service";

type Balance = { accrued: number; carried: number; taken: number };
type Training = { title: string; date: string; status: "completed" | "enrolled" | "no_show" };
type Absence = { start: string; end: string };
type Band = { grade: string; minimum: number; maximum: number };

export function leaveBalance(row: Balance) {
  // R9. The HRIS already accounts for days taken. Do not deduct requests again.
  return { ...row, remaining: row.accrued + row.carried - row.taken };
}

export function trainingProgress(records: Training[], date: string) {
  // R11. Cancelled enrollments are excluded in SQL. Future sessions belong in the calendar.
  const sessions = records.filter((item) => item.date <= date);
  const completed = sessions.filter((item) => item.status === "completed").length;
  return { sessions, completed, percent: sessions.length ? Math.round((100 * completed) / sessions.length) : null };
}

async function readSelf<T>(db: Database, user: SafeUser, read: (tx: DbExecutor, id: number) => Promise<T>) {
  // The personal view always targets the verified caller, including managers.
  if (user.role !== user.persona || (user.role !== "employee" && user.role !== "manager")) return null;
  return db.transaction(
    async (tx) => {
      const id = user.employee_id;
      if ((await checkEmployee(tx, id, user.role)) !== "active") return null;
      return read(tx, id);
    },
    { accessMode: "read only" },
  );
}

export function employeeOverview(db: Database, user: SafeUser) {
  return readSelf(db, user, async (tx, id) => {
    const year = Number(REFERENCE_DATE.slice(0, 4));
    const {
      rows: [balance],
    } = await tx.execute<Balance>(sql`
      SELECT accrued_days::float8 AS accrued, carried_over_days::float8 AS carried, taken_days::float8 AS taken
      FROM secure.leave_balances
      WHERE employee_id = ${id} AND year = ${year} AND leave_type_code = 'CP'`);

    const { rows: absences } = await tx.execute<Absence>(sql`
      SELECT to_char(start_date, 'YYYY-MM-DD') AS "start", to_char(end_date, 'YYYY-MM-DD') AS "end"
      FROM secure.leave_requests
      WHERE employee_id = ${id} AND status = 'approved' AND end_date >= ${REFERENCE_DATE}::date
      ORDER BY start_date, request_id LIMIT 3`);

    const { rows: courses } = await tx.execute<Training>(sql`
      SELECT t.title, to_char(e.session_date, 'YYYY-MM-DD') AS date, e.status
      FROM secure.training_enrollments e
      JOIN secure.trainings t ON t.training_id = e.training_id
      WHERE e.employee_id = ${id} AND e.status <> 'cancelled'
      ORDER BY e.session_date DESC, e.enrollment_id`);

    const {
      rows: [position],
    } = await tx.execute<{ grade: string }>(sql`
      SELECT p.grade FROM secure.employee_directory d
      JOIN secure.job_positions p ON p.position_id = d.position_id WHERE d.employee_id = ${id}`);

    const { rows: bands } = await tx.execute<Band>(sql`
      SELECT grade, min_salary AS minimum, max_salary AS maximum
      FROM secure.salary_grid ORDER BY grade`);

    // Public policy milestones from RH-POL-004 (calendar year) and the
    // compensation policy §2 (effective date for approved individual raises).
    const events = [
      ...absences.map(({ start, end }) => ({
        kind: start < REFERENCE_DATE ? ("end" as const) : ("absence" as const),
        date: start < REFERENCE_DATE ? end : start,
        start,
        end,
      })),
      ...courses
        .filter((c) => c.date >= REFERENCE_DATE && c.status === "enrolled")
        .map(({ title, date }) => ({ kind: "training" as const, date, title })),
      { kind: "yearEnd" as const, date: year + "-12-31" },
      { kind: "review" as const, date: year + 1 + "-01-01" },
    ]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 3);

    return {
      date: REFERENCE_DATE,
      balance: balance ? leaveBalance(balance) : null,
      events,
      training: trainingProgress(courses, REFERENCE_DATE),
      grade: position?.grade ?? null,
      bands,
    };
  });
}

export type EmployeeOverview = NonNullable<Awaited<ReturnType<typeof employeeOverview>>>;

// R4. Deliberately separate from the initial page and public salary grid.
export function employeeSalary(db: Database, user: SafeUser) {
  return readSelf(db, user, async (tx, id) => {
    const {
      rows: [row],
    } = await tx.execute<{ base_salary: number }>(sql`
      SELECT base_salary FROM secure.salaries
      WHERE employee_id = ${id} AND effective_date <= ${REFERENCE_DATE}::date
      ORDER BY effective_date DESC, salary_id DESC LIMIT 1`);
    return row?.base_salary ?? null;
  });
}
