import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, gt, gte, isNull, lt, ne, or, sql } from "drizzle-orm";
import { events, shifts, tasks, transactions } from "../db/schema.js";
import { dayRange, localDate } from "../lib/time.js";
import { eventOut, shiftOut, taskOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { TodayQuery } from "../schemas.js";
import { monthSummary } from "./money.js";

export const todayRoutes: FastifyPluginAsync = async (app) => {
  app.get("/today", async (req) => {
    const q = parse(TodayQuery, req.query);
    const date = q.date ?? localDate(new Date());
    const { start, end } = dayRange(date);
    const owner = req.ownerId;
    const db = app.db;
    const month = date.slice(0, 7);

    const [due, overdue, evs, shs, spent, summary, budgeted] = await Promise.all([
      db.select().from(tasks).where(and(eq(tasks.ownerId, owner), ne(tasks.status, "done"),
        gte(tasks.dueAt, start), lt(tasks.dueAt, end))).orderBy(asc(tasks.dueAt), asc(tasks.createdAt)),
      db.select().from(tasks).where(and(eq(tasks.ownerId, owner), ne(tasks.status, "done"),
        lt(tasks.dueAt, start))).orderBy(asc(tasks.dueAt), asc(tasks.createdAt)),
      // events overlapping the local day; point events (no endsAt) count if they start within it
      db.select().from(events).where(and(eq(events.ownerId, owner), lt(events.startsAt, end),
        or(gt(events.endsAt, start), and(isNull(events.endsAt), gte(events.startsAt, start))))).orderBy(asc(events.startsAt)),
      db.select().from(shifts).where(and(eq(shifts.ownerId, owner), lt(shifts.startsAt, end), gt(shifts.endsAt, start)))
        .orderBy(asc(shifts.startsAt)),
      db.select({ s: sql<string>`coalesce(sum(${transactions.amountMinor}), 0)` }).from(transactions)
        .where(and(eq(transactions.ownerId, owner), eq(transactions.kind, "expense"), eq(transactions.occurredOn, date))),
      monthSummary(db, owner, month),
      db.execute(sql`
        select coalesce(sum(b.limit_minor), 0)::bigint as total_limit,
               coalesce((select sum(t.amount_minor) from transactions t
                 where t.owner_id = ${owner} and t.kind = 'expense'
                   and t.occurred_on >= ${month + "-01"} and t.occurred_on < (${month + "-01"}::date + interval '1 month')
                   and t.category_id in (select b2.category_id from budgets b2
                                         where b2.owner_id = ${owner} and b2.month = ${month + "-01"})), 0)::bigint as budgeted_spent
        from budgets b where b.owner_id = ${owner} and b.month = ${month + "-01"}`),
    ]);
    const b = (budgeted.rows as any[])[0];
    const totalLimit = Number(b.total_limit);
    const budgetedSpent = Number(b.budgeted_spent);

    return {
      date,
      tasksDue: due.map(taskOut),
      overdueTasks: overdue.map(taskOut),
      events: evs.map(eventOut),
      shifts: shs.map(shiftOut),
      spentToday: Number(spent[0]?.s ?? 0),
      monthBudgetSummary: {
        month,
        income: summary.income,
        expenses: summary.expenses,
        net: summary.net,
        totalLimit,
        budgetedSpent,
        remaining: totalLimit - budgetedSpent,
      },
    };
  });
};
