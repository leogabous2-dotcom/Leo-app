import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import { budgets, categories, transactions } from "../db/schema.js";
import { conflict, notFound, unprocessable } from "../lib/errors.js";
import { paginate, withId } from "../lib/pagination.js";
import { budgetOut, categoryOut, transactionOut } from "../lib/serialize.js";
import { localDate, monthInfo } from "../lib/time.js";
import { parse } from "../app.js";
import {
  BudgetListQuery, BudgetPut, CategoryCreate, CategoryListQuery, CategoryPatch, IdParams, SummaryQuery,
  TransactionCreate, TransactionListQuery, TransactionPatch,
} from "../schemas.js";
import { getCategoryOwned } from "./helpers.js";

const kindMismatch = (catKind: string) => unprocessable(
  `Kategorin är en ${catKind === "income" ? "inkomst" : "utgift"}skategori och kan inte användas för den här transaktionen`,
  { categoryId: "Kategorins typ stämmer inte med transaktionens typ" },
  "category_kind_mismatch",
);

async function checkCategoryKind(db: any, ownerId: string, categoryId: string | null | undefined, kind: string) {
  if (!categoryId) return;
  const c = await getCategoryOwned(db, ownerId, categoryId);
  if (c.kind !== kind) throw kindMismatch(c.kind);
}

// ---------------- categories ----------------
export const categoryRoutes: FastifyPluginAsync = async (app) => {
  app.get("/categories", async (req) => {
    const q = parse(CategoryListQuery, req.query);
    const conds: SQL[] = [eq(categories.ownerId, req.ownerId)];
    if (q.kind) conds.push(eq(categories.kind, q.kind));
    if (q.archived !== undefined) conds.push(eq(categories.archived, q.archived));
    const page = await paginate<typeof categories.$inferSelect>(
      (where, orderBy, limit) => app.db.select().from(categories)
        .where(and(...conds, where)).orderBy(...orderBy).limit(limit) as any,
      withId(categories.id, [
        { col: categories.kind, dir: "asc", cast: "txn_kind", value: (r) => r.kind },
        { col: categories.name, dir: "asc", cast: "text", expr: sql`lower(${categories.name})`, value: (r) => r.name.toLowerCase() },
      ]),
      q,
    );
    return { items: page.items.map(categoryOut), nextCursor: page.nextCursor };
  });

  app.post("/categories", async (req, reply) => {
    const b = parse(CategoryCreate, req.body);
    const [dup] = await app.db.select({ id: categories.id }).from(categories).where(and(
      eq(categories.ownerId, req.ownerId), eq(categories.kind, b.kind), sql`lower(${categories.name}) = lower(${b.name})`));
    if (dup) throw conflict("Det finns redan en kategori med det namnet och den typen", "category_exists");
    const [c] = await app.db.insert(categories).values({
      ownerId: req.ownerId, name: b.name, kind: b.kind, color: b.color ?? null, icon: b.icon ?? null,
    }).returning();
    return reply.status(201).send(categoryOut(c));
  });

  app.patch("/categories/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(CategoryPatch, req.body);
    const [existing] = await app.db.select().from(categories).where(and(eq(categories.id, id), eq(categories.ownerId, req.ownerId)));
    if (!existing) throw notFound("Kategorin");
    if (b.kind !== undefined && b.kind !== existing.kind) {
      const [used] = await app.db.select({ id: transactions.id }).from(transactions)
        .where(and(eq(transactions.ownerId, req.ownerId), eq(transactions.categoryId, id))).limit(1);
      if (used) throw conflict("Det går inte att ändra typ på en kategori som har transaktioner", "category_in_use");
    }
    const set: Partial<typeof categories.$inferInsert> = {};
    if (b.name !== undefined) set.name = b.name;
    if (b.kind !== undefined) set.kind = b.kind;
    if (b.color !== undefined) set.color = b.color;
    if (b.icon !== undefined) set.icon = b.icon;
    if (b.archived !== undefined) set.archived = b.archived;
    if (!Object.keys(set).length) return categoryOut(existing);
    const [c] = await app.db.update(categories).set(set)
      .where(and(eq(categories.id, id), eq(categories.ownerId, req.ownerId))).returning();
    return categoryOut(c);
  });

  // Delete archives the category if it is referenced by transactions or budgets; otherwise removes it.
  app.delete("/categories/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    await app.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(categories).where(and(eq(categories.id, id), eq(categories.ownerId, req.ownerId)));
      if (!existing) throw notFound("Kategorin");
      const [t] = await tx.select({ id: transactions.id }).from(transactions).where(eq(transactions.categoryId, id)).limit(1);
      const [b] = await tx.select({ id: budgets.id }).from(budgets).where(eq(budgets.categoryId, id)).limit(1);
      if (t || b) {
        await tx.update(categories).set({ archived: true }).where(and(eq(categories.id, id), eq(categories.ownerId, req.ownerId)));
      } else {
        await tx.delete(categories).where(and(eq(categories.id, id), eq(categories.ownerId, req.ownerId)));
      }
    });
    return reply.status(204).send();
  });
};

// ---------------- transactions ----------------
export const transactionRoutes: FastifyPluginAsync = async (app) => {
  app.get("/transactions", async (req) => {
    const q = parse(TransactionListQuery, req.query);
    const conds: SQL[] = [eq(transactions.ownerId, req.ownerId)];
    if (q.from) conds.push(gte(transactions.occurredOn, q.from));
    if (q.to) conds.push(sql`${transactions.occurredOn} <= ${q.to}`);
    if (q.categoryId) conds.push(eq(transactions.categoryId, q.categoryId));
    if (q.kind) conds.push(eq(transactions.kind, q.kind));
    const page = await paginate<typeof transactions.$inferSelect>(
      (where, orderBy, limit) => app.db.select().from(transactions)
        .where(and(...conds, where)).orderBy(...orderBy).limit(limit) as any,
      withId(transactions.id, [
        { col: transactions.occurredOn, dir: "desc", cast: "date", value: (r) => r.occurredOn },
        { col: transactions.createdAt, dir: "desc", cast: "timestamptz",
          expr: sql`date_trunc('milliseconds', ${transactions.createdAt})`, value: (r) => r.createdAt.toISOString() },
      ]),
      q,
    );
    return { items: page.items.map(transactionOut), nextCursor: page.nextCursor };
  });

  app.post("/transactions", async (req, reply) => {
    const b = parse(TransactionCreate, req.body);
    await checkCategoryKind(app.db, req.ownerId, b.categoryId, b.kind);
    const [t] = await app.db.insert(transactions).values({
      ownerId: req.ownerId, kind: b.kind, amountMinor: b.amountMinor, occurredOn: b.occurredOn,
      categoryId: b.categoryId ?? null, description: b.description ?? null, source: "manual",
    }).returning();
    return reply.status(201).send(transactionOut(t));
  });

  app.patch("/transactions/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(TransactionPatch, req.body);
    const [existing] = await app.db.select().from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.ownerId, req.ownerId)));
    if (!existing) throw notFound("Transaktionen");
    const kind = b.kind ?? existing.kind;
    const categoryId = b.categoryId !== undefined ? b.categoryId : existing.categoryId;
    await checkCategoryKind(app.db, req.ownerId, categoryId, kind);
    const set: Partial<typeof transactions.$inferInsert> = { kind, categoryId };
    if (b.amountMinor !== undefined) set.amountMinor = b.amountMinor;
    if (b.occurredOn !== undefined) set.occurredOn = b.occurredOn;
    if (b.description !== undefined) set.description = b.description;
    const [t] = await app.db.update(transactions).set(set)
      .where(and(eq(transactions.id, id), eq(transactions.ownerId, req.ownerId))).returning();
    return transactionOut(t);
  });

  app.delete("/transactions/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.ownerId, req.ownerId))).returning({ id: transactions.id });
    if (!rows.length) throw notFound("Transaktionen");
    return reply.status(204).send();
  });
};

// ---------------- budgets ----------------
export const budgetRoutes: FastifyPluginAsync = async (app) => {
  app.get("/budgets", async (req) => {
    const q = parse(BudgetListQuery, req.query);
    const conds: SQL[] = [eq(budgets.ownerId, req.ownerId)];
    if (q.month) conds.push(eq(budgets.month, `${q.month}-01`));
    const page = await paginate<typeof budgets.$inferSelect>(
      (where, orderBy, limit) => app.db.select().from(budgets)
        .where(and(...conds, where)).orderBy(...orderBy).limit(limit) as any,
      withId(budgets.id, [
        { col: budgets.month, dir: "desc", cast: "date", value: (r) => r.month },
        { col: budgets.categoryId, dir: "asc", cast: "uuid", value: (r) => r.categoryId },
      ]),
      q,
    );
    return { items: page.items.map(budgetOut), nextCursor: page.nextCursor };
  });

  app.put("/budgets", async (req) => {
    const b = parse(BudgetPut, req.body);
    const cat = await getCategoryOwned(app.db, req.ownerId, b.categoryId);
    if (cat.kind !== "expense") {
      throw unprocessable("Budgetar kan bara sättas för utgiftskategorier", { categoryId: "Inte en utgiftskategori" }, "category_kind_mismatch");
    }
    const [row] = await app.db.insert(budgets)
      .values({ ownerId: req.ownerId, categoryId: b.categoryId, month: `${b.month}-01`, limitMinor: b.limitMinor })
      .onConflictDoUpdate({
        target: [budgets.ownerId, budgets.categoryId, budgets.month],
        set: { limitMinor: b.limitMinor },
      }).returning();
    return budgetOut(row);
  });
};

// ---------------- summary ----------------
export async function monthSummary(db: any, ownerId: string, month: string) {
  const { start, next, days } = monthInfo(month);
  const totals = await db.execute(sql`
    select kind, coalesce(sum(amount_minor), 0)::bigint as total
    from transactions
    where owner_id = ${ownerId} and occurred_on >= ${start} and occurred_on < ${next}
    group by kind`);
  let income = 0, expenses = 0;
  for (const r of totals.rows as any[]) {
    if (r.kind === "income") income = Number(r.total); else expenses = Number(r.total);
  }

  const byCat = await db.execute(sql`
    select c.id as category_id, coalesce(s.spent, 0)::bigint as spent, b.limit_minor
    from categories c
    left join (
      select category_id, sum(amount_minor) as spent from transactions
      where owner_id = ${ownerId} and kind = 'expense' and occurred_on >= ${start} and occurred_on < ${next}
      group by category_id
    ) s on s.category_id = c.id
    left join budgets b on b.category_id = c.id and b.owner_id = ${ownerId} and b.month = ${start}
    where c.owner_id = ${ownerId} and c.kind = 'expense'
      and (not c.archived or s.spent is not null or b.limit_minor is not null)
    order by lower(c.name)`);
  const byCategory = (byCat.rows as any[]).map((r) => {
    const spent = Number(r.spent);
    const limit = r.limit_minor == null ? null : Number(r.limit_minor);
    return { categoryId: r.category_id as string | null, spent, limit, remaining: limit == null ? null : limit - spent };
  });
  const [uncat] = (await db.execute(sql`
    select coalesce(sum(amount_minor), 0)::bigint as spent from transactions
    where owner_id = ${ownerId} and kind = 'expense' and category_id is null
      and occurred_on >= ${start} and occurred_on < ${next}`)).rows as any[];
  if (Number(uncat.spent) > 0) byCategory.push({ categoryId: null, spent: Number(uncat.spent), limit: null, remaining: null });

  const dailyRows = await db.execute(sql`
    select occurred_on::text as d, sum(amount_minor)::bigint as spent from transactions
    where owner_id = ${ownerId} and kind = 'expense' and occurred_on >= ${start} and occurred_on < ${next}
    group by occurred_on`);
  const byDay = new Map((dailyRows.rows as any[]).map((r) => [r.d, Number(r.spent)]));
  const daily = days.map((date) => ({ date, spent: byDay.get(date) ?? 0 }));

  return { month, income, expenses, net: income - expenses, byCategory, daily };
}

export const summaryRoutes: FastifyPluginAsync = async (app) => {
  app.get("/summary", async (req) => {
    const q = parse(SummaryQuery, req.query);
    return monthSummary(app.db, req.ownerId, q.month ?? localDate(new Date()).slice(0, 7));
  });
};
void asc; void lt;
