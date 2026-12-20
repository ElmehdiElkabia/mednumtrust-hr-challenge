import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { HR_COPY, isMetric, percent } from "@/components/hr/copy";
import type { Database, DbExecutor } from "@/server/db/client";
import type { SafeUser } from "@/server/services/auth-service";
import { hrOverview, turnover } from "@/server/services/hr-overview";

const hr: SafeUser = {
  employee_id: 13,
  role: "hr_admin",
  persona: "hr_admin",
  first_name: "HR",
  last_name: "Admin",
  department: null,
  job_title: null,
  site: null,
};

function database({ active = true, empty = false } = {}) {
  const dialect = new PgDialect();
  const queries: ReturnType<PgDialect["sqlToQuery"]>[] = [];
  const execute = async (statement: SQL) => {
    const query = dialect.sqlToQuery(statement);
    queries.push(query);
    const sql = query.sql;
    if (sql.includes("AS active") && sql.includes("employee_id =")) return { rows: [{ active }] };
    if (sql.includes("AS departures")) return { rows: [{ active: 28, onLeave: 3, departures: 2 }] };
    if (!empty && sql.includes("generate_series"))
      return {
        rows: [
          { date: "2026-01-01", count: 20 },
          { date: "2026-12-01", count: 28 },
        ],
      };
    if (!empty && sql.includes("secure.job_postings"))
      return { rows: [{ postings: 2, vacancies: 5, filled: 1, days: 10 }] };
    return { rows: [] };
  };
  const transaction = vi.fn((run: (tx: DbExecutor) => Promise<unknown>) => run({ execute } as unknown as DbExecutor));
  return { db: { transaction } as unknown as Database, transaction, queries };
}

describe("HR dashboard", () => {
  it.each(["employee", "manager"] as const)(
    "denies %s and mismatched HR personas before any data access",
    async (role) => {
      const { db, transaction } = database();
      expect(await hrOverview(db, { ...hr, role, persona: role })).toBeNull();
      expect(await hrOverview(db, { ...hr, persona: role })).toBeNull();
      expect(await hrOverview(db, { ...hr, role })).toBeNull();
      expect(transaction).not.toHaveBeenCalled();
    },
  );
  it("checks the session identity again before reading the HR aggregates", async () => {
    const { db, queries } = database({ active: false });
    expect(await hrOverview(db, hr)).toBeNull();
    expect(queries).toHaveLength(2);
    expect(queries[0]).toMatchObject({
      sql: expect.stringContaining("secure.set_identity"),
      params: [hr.employee_id, "hr_admin"],
    });
  });
  it("uses one read-only snapshot with no private fields or individual employee projections", async () => {
    const { db, queries, transaction } = database();
    const result = await hrOverview(db, hr);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      accessMode: "read only",
      isolationLevel: "repeatable read",
    });
    expect(result?.turnover).toBe(10);
    expect(result?.workforce.active).toBe(28);
    const sql = queries
      .slice(2)
      .map((q) => q.sql)
      .join(" ");
    expect(sql).not.toMatch(
      /employee_id|first_name|last_name|private|medical|salary|salaries|termination_reason|leave_type|candidate|public\.|select\s+\*/i,
    );
    expect(sql).toContain("termination_date IS NULL AND status = 'on_leave'");
    for (const name of ["departments", "sites"]) {
      const distribution = queries.find((q) => q.sql.includes("secure." + name));
      expect(distribution?.sql).toContain("e.termination_date IS NULL");
    }
  });
  it("uses R2 historical boundaries and R7 departures through the reference date", async () => {
    const { db, queries } = database();
    await hrOverview(db, hr);
    const history = queries.find((q) => q.sql.includes("generate_series"))!;
    expect(history.params).toEqual(["2026-01-01", "2026-12-01"]);
    expect(history.sql).toContain("interval '1 month'");
    expect(history.sql).toContain("e.hire_date <= m.day");
    expect(history.sql).toContain("e.termination_date IS NULL OR e.termination_date > m.day");
    const workforce = queries.find((q) => q.sql.includes("AS departures"))!;
    expect(workforce.sql).toContain("termination_date BETWEEN");
    expect(workforce.params).toEqual(history.params);
  });
  it("distinguishes postings from vacancies and limits R13 to filled jobs closed this year", async () => {
    const { db, queries } = database();
    const result = await hrOverview(db, hr);
    expect(result?.recruitment).toEqual({ postings: 2, vacancies: 5, filled: 1, days: 10 });
    const jobs = queries.find((q) => q.sql.includes("secure.job_postings"))!;
    expect(jobs.sql).toContain("sum(headcount) FILTER (WHERE pending)");
    expect(jobs.sql).toContain("status = 'filled' AND close_date BETWEEN");
    expect(jobs.sql).toContain("close_date - open_date AS days");
    expect(jobs.sql).toContain("avg(days) FILTER (WHERE filled)");
    expect(jobs.params).toEqual(["2026-01-01", "2026-12-01", "2026-12-01"]);
  });
  it("does not infer historical points, recruitment results or turnover without a baseline", async () => {
    const { db } = database({ empty: true });
    expect(await hrOverview(db, hr)).toMatchObject({ history: [], turnover: null, recruitment: null });
    expect(turnover(1, 0)).toBeNull();
    expect(turnover(0, 1)).toBe(0);
  });
  it("allows only bilingual preset metric prompts and localizes percentages", () => {
    for (const topic of Object.keys(HR_COPY.fr.prompts)) {
      expect(isMetric(topic)).toBe(true);
      if (isMetric(topic)) expect(HR_COPY.en.prompts[topic]).toMatch(/\?$/);
    }
    for (const topic of ["constructor", "__proto__", "salary", ["sites"], undefined])
      expect(isMetric(topic)).toBe(false);
    expect(percent(100 / 3, "fr")).toBe("33,3 %");
    expect(percent(100 / 3, "en")).toBe("33.3%");
  });
});
