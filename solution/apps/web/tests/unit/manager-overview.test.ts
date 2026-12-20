import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { REFERENCE_DATE } from "@/server/contracts/validators";
import type { Database, DbExecutor } from "@/server/db/client";
import type { SafeUser } from "@/server/services/auth-service";
import { managerOverview, teamSchedule, workWeek } from "@/server/services/manager-overview";

const manager: SafeUser = {
  employee_id: 25,
  role: "manager",
  persona: "manager",
  first_name: "Team",
  last_name: "Lead",
  department: null,
  job_title: null,
  site: null,
};

const member = {
  name: "Direct report",
  job: "Developer",
  site: null,
  absent: [],
  sessions: [],
  completed: 1,
  total: 1,
};
const four = Array.from({ length: 4 }, (_, i) => ({ ...member, name: "Member " + i }));

function database(active: boolean) {
  const dialect = new PgDialect();
  const queries: ReturnType<PgDialect["sqlToQuery"]>[] = [];
  const execute = async (statement: SQL) => {
    const query = dialect.sqlToQuery(statement);
    queries.push(query);
    if (query.sql.includes("AS active")) return { rows: [{ active }] };
    return { rows: [member] };
  };
  const transaction = vi.fn((run: (tx: DbExecutor) => Promise<unknown>) => run({ execute } as unknown as DbExecutor));
  return { db: { transaction } as unknown as Database, queries, transaction };
}

describe("manager overview", () => {
  it("uses UTC workweeks across month and year boundaries and rejects invalid query strings", () => {
    expect(workWeek("2027-01-03")).toEqual({
      days: ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"],
      previous: "2026-12-21",
      next: "2027-01-04",
    });
    for (const invalid of ["2026-02-30", "today", ["2026-01-01"], undefined]) {
      expect(workWeek(invalid).days).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
    }
  });
  it("gives absence priority, counts each person once, and weights completion by sessions", () => {
    const row = {
      ...member,
      absent: [REFERENCE_DATE],
      sessions: [REFERENCE_DATE, "2026-12-02"],
      completed: 2,
      total: 6,
    };
    const result = teamSchedule([row, ...four], workWeek(undefined));
    expect(result.members[0]?.days).toEqual(["available", "away", "training", "available", "available"]);
    expect(result.summary?.coverage.map((d) => d.count)).toEqual([5, 4, 4, 5, 5]);
    expect(result.training).toEqual({ completed: 6, total: 10, percent: 60 });
    const next = teamSchedule([row, ...four], workWeek(result.week.next));
    expect(next.summary).toMatchObject({ size: 5, available: 4 });
    expect(next.summary?.coverage.every((d) => d.count === 5)).toBe(true);
  });
  it("suppresses small populations separately for availability and training", () => {
    const week = workWeek(undefined);
    expect(teamSchedule(four, week)).toMatchObject({ summary: null, training: null });
    const noSessions = teamSchedule([...four, { ...member, completed: 0, total: 0 }], week);
    expect(noSessions.summary?.size).toBe(5);
    expect(noSessions.training).toBeNull();
    expect(teamSchedule([], week)).toMatchObject({ summary: null, training: null, members: [] });
  });
  it("keeps only professional details, daily states and progress in the browser payload", () => {
    const row = {
      ...member,
      employee_id: 99,
      leave_type_code: "private",
      base_salary: 12345,
      absent: [REFERENCE_DATE],
    };
    expect(teamSchedule([row], workWeek(undefined)).members).toEqual([
      {
        name: member.name,
        job: member.job,
        site: null,
        total: 1,
        completed: 1,
        days: ["available", "away", "available", "available", "available"],
      },
    ]);
  });
  it("rejects other roles and inconsistent personas before reading records", async () => {
    const { db, transaction } = database(true);
    for (const role of ["employee", "hr_admin"] as const) {
      expect(await managerOverview(db, { ...manager, role, persona: role }, undefined)).toBeNull();
      expect(await managerOverview(db, { ...manager, persona: role }, undefined)).toBeNull();
    }
    expect(transaction).not.toHaveBeenCalled();
  });
  it("stops on a revoked manager before querying the team", async () => {
    const { db, queries } = database(false);
    expect(await managerOverview(db, manager, undefined)).toBeNull();
    expect(queries).toHaveLength(2);
  });
  it("binds the checked identity to active direct reports and reads only scoped calendar fields", async () => {
    const { db, queries, transaction } = database(true);
    await managerOverview(db, manager, "2026-12-09");
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      accessMode: "read only",
      isolationLevel: "repeatable read",
    });
    expect(queries[0]).toMatchObject({ sql: expect.stringContaining("secure.set_identity"), params: [25, "manager"] });
    expect(queries).toHaveLength(3);
    const query = queries[2]!;
    expect(query.params).toEqual([
      25,
      25,
      "2026-12-07",
      REFERENCE_DATE,
      REFERENCE_DATE,
      REFERENCE_DATE,
      REFERENCE_DATE,
    ]);
    expect(query.sql).toMatch(
      /FROM secure.employees e\s+WHERE e.manager_id = \$1 AND e.employee_id <> \$2\s+AND e.termination_date IS NULL/,
    );
    expect(query.sql).toContain("l.employee_id = m.employee_id AND l.status = 'approved'");
    expect(query.sql).toContain("t.employee_id = m.employee_id AND t.status <> 'cancelled'");
    expect(query.sql).toMatch(/t.status = 'completed' AND t.session_date <=/);
    expect(query.sql).toMatch(/FILTER \(WHERE t.session_date <=/);
    expect(query.sql).not.toMatch(/salar|private|medical|leave_type|reason|score|public\./i);
  });
});
