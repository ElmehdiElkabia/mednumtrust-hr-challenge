import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { revealSalary } from "@/app/(workspace)/overview/actions";
import { employeePrompt } from "@/components/employee/copy";
import { REFERENCE_DATE } from "@/server/contracts/validators";
import type { Database, DbExecutor } from "@/server/db/client";
import type { SafeUser } from "@/server/services/auth-service";
import { employeeOverview, employeeSalary, leaveBalance, trainingProgress } from "@/server/services/employee-overview";

const { session, context } = vi.hoisted(() => ({ session: vi.fn(), context: vi.fn() }));
vi.mock("@/server/auth/workspace-session", () => ({ requireWorkspaceSession: session }));
vi.mock("@/server/context", () => ({ getAppContext: context }));

const employee: SafeUser = {
  persona: "employee",
  role: "employee",
  employee_id: 82,
  first_name: "Test",
  last_name: "User",
  job_title: null,
  site: null,
  department: null,
};

function database(active = true) {
  const dialect = new PgDialect();
  const queries: ReturnType<PgDialect["sqlToQuery"]>[] = [];
  const execute = async (statement: SQL) => {
    const query = dialect.sqlToQuery(statement);
    queries.push(query);
    if (query.sql.includes("FROM secure.employees")) return { rows: [{ active }] };
    if (query.sql.includes("FROM secure.salaries")) return { rows: [{ base_salary: 41234 }] };
    if (query.sql.includes("FROM secure.leave_requests")) return { rows: [{ start: "2026-11-30", end: "2026-12-04" }] };
    if (query.sql.includes("FROM secure.training_enrollments")) {
      return { rows: [{ date: "2026-12-03", title: "Test", status: "enrolled" }] };
    }
    return { rows: [] };
  };
  const transaction = vi.fn((run: (tx: DbExecutor) => Promise<unknown>) => run({ execute } as unknown as DbExecutor));
  return { db: { transaction } as unknown as Database, queries, transaction };
}

describe("employee dashboard", () => {
  it("applies R9 once, preserving half days and negative balances", () => {
    expect(leaveBalance({ accrued: 8, carried: 1.5, taken: 6 }).remaining).toBe(3.5);
    expect(leaveBalance({ accrued: 2, carried: 0, taken: 2.5 }).remaining).toBe(-0.5);
  });

  it("counts sessions through the challenge date, including no-shows in the denominator", () => {
    expect(
      trainingProgress(
        [
          { title: "A", date: REFERENCE_DATE, status: "completed" },
          { title: "B", date: "2024-10-20", status: "no_show" },
          { title: "C", date: "2027-01-02", status: "enrolled" },
        ],
        REFERENCE_DATE,
      ),
    ).toMatchObject({ completed: 1, percent: 50 });
    expect(trainingProgress([], REFERENCE_DATE).percent).toBeNull();
  });

  it("sets transaction-scoped identity, reads only own records and never loads salary with the page", async () => {
    const { db, queries, transaction } = database();
    const data = await employeeOverview(db, employee);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { accessMode: "read only" });
    expect(queries[0]).toMatchObject({
      sql: expect.stringContaining("secure.set_identity"),
      params: [employee.employee_id, "employee"],
    });
    for (const table of ["leave_balances", "leave_requests", "training_enrollments", "employee_directory"]) {
      const query = queries.find((q) => q.sql.includes("secure." + table));
      expect(query?.sql).toContain("employee_id = $1");
      expect(query?.params[0]).toBe(employee.employee_id);
    }
    expect(queries.some((q) => q.sql.includes("secure.salaries"))).toBe(false);
    expect(queries.find((q) => q.sql.includes("secure.training_enrollments"))?.sql).toContain("status <> 'cancelled'");
    expect(data?.balance).toBeNull();
    expect(data?.training.percent).toBeNull();
    expect(data?.events.map((e) => e.kind)).toEqual(["training", "end", "yearEnd"]);
    expect(data?.bands).toEqual([]);
  });

  it("excludes inactive accounts and stops before any confidential read", async () => {
    const { db, queries } = database(false);
    expect(await employeeSalary(db, employee)).toBeNull();
    expect(await employeeOverview(db, employee)).toBeNull();
    expect(queries).toHaveLength(4);
    expect(queries.every((q) => /secure\.(set_identity|employees)/.test(q.sql))).toBe(true);
  });

  it("restricts a manager's personal dashboard and salary action to the signed-in manager", async () => {
    const { db, queries } = database();
    const user: SafeUser = { ...employee, employee_id: 25, role: "manager", persona: "manager" };
    expect(await employeeOverview(db, user)).not.toBeNull();
    expect(queries.some((q) => q.sql.includes("secure.salaries"))).toBe(false);
    session.mockResolvedValueOnce({ user });
    context.mockReturnValueOnce({ db });
    expect(await revealSalary()).toBe(41234);
    expect(queries.at(-1)?.params).toEqual([25, REFERENCE_DATE]);
    for (const q of queries) {
      if (q.sql.includes("secure.salary_grid")) continue;
      if (q.sql.includes("secure.set_identity")) expect(q.params).toEqual([25, "manager"]);
      else {
        expect(q.sql).toContain("employee_id = $1");
        expect(q.params[0]).toBe(25);
      }
    }
  });

  it("rejects a manager role with an inconsistent persona", async () => {
    const { db, transaction } = database();
    const user: SafeUser = { ...employee, role: "manager" };
    expect(await employeeOverview(db, user)).toBeNull();
    expect(await employeeSalary(db, user)).toBeNull();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("keeps the personal view separate from HR administration", async () => {
    const role = "hr_admin" as const;
    const { db, transaction } = database();
    const user = { ...employee, role, persona: role };
    expect(await employeeOverview(db, user)).toBeNull();
    expect(await employeeSalary(db, user)).toBeNull();
    session.mockResolvedValueOnce({ user });
    expect(await revealSalary()).toBeNull();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("revalidates the session for each reveal and selects only the current employee's salary under R4", async () => {
    const { db, queries } = database();
    context.mockReturnValueOnce({ db });
    session.mockResolvedValueOnce({ user: employee }).mockResolvedValueOnce(null);
    expect(await revealSalary()).toBe(41234);
    expect(queries.at(-1)?.params).toEqual([employee.employee_id, REFERENCE_DATE]);
    expect(queries.at(-1)?.sql).toMatch(
      /employee_id = \$1 AND effective_date <= \$2::date\s+ORDER BY effective_date DESC, salary_id DESC LIMIT 1/,
    );
    expect(await revealSalary()).toBeNull();
  });

  it("does not propagate database errors to the reveal control", async () => {
    session.mockResolvedValueOnce({ user: employee });
    context.mockReturnValueOnce({ db: { transaction: () => Promise.reject(new Error("private diagnostic")) } });
    expect(await revealSalary()).toBeNull();
  });

  it("accepts only predefined bilingual topics for the assistant", () => {
    expect(employeePrompt("leave", "fr")).toContain("congés");
    expect(employeePrompt("pay", "en")).toContain("salary");
    expect(employeePrompt("training", "fr")).toContain("formations");
    expect(employeePrompt("custom text", "fr")).toBeUndefined();
  });
});
