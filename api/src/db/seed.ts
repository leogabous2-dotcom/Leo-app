import { and, eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { env } from "../env.js";
import { hashPassword } from "../lib/password.js";
import { createDb, type DbOrTx } from "./client.js";
import { categories, users } from "./schema.js";
import { sql } from "drizzle-orm";

// Earlier versions seeded English names (and "Räkningar"/"Hyra" in the first Swedish set).
// Rename in place so transactions keep their category. Each entry: [old names..., new name, kind].
const LEGACY_RENAMES: { from: string[]; to: string; kind: "expense" | "income" }[] = [
  { from: ["Groceries"], to: "Mat", kind: "expense" },
  { from: ["Eating out"], to: "Restaurang", kind: "expense" },
  { from: ["Housing", "Hyra"], to: "Boende", kind: "expense" },
  { from: ["Health"], to: "Hälsa", kind: "expense" },
  { from: ["Fun"], to: "Nöje", kind: "expense" },
  { from: ["Other"], to: "Övrigt", kind: "expense" },
  { from: ["Salary"], to: "Lön", kind: "income" },
];
// Leftovers from earlier seeds, removed only if nothing references them.
const LEGACY_REMOVABLE: { name: string; kind: "expense" | "income" }[] = [{ name: "Räkningar", kind: "expense" }];
import { DEFAULT_CATEGORIES } from "./seed-data.js";

/** Idempotent: creates the owner if missing and ensures the default categories exist. */
export async function seedOwner(db: DbOrTx, input: { email: string; password: string; name?: string }) {
  const email = input.email.trim().toLowerCase();
  let [user] = await db.select().from(users).where(eq(users.email, email));
  let created = false;
  if (!user) {
    [user] = await db.insert(users).values({
      email, passwordHash: await hashPassword(input.password), name: input.name ?? "Leo", role: "owner",
    }).returning();
    created = true;
  }
  for (const { from, to, kind } of LEGACY_RENAMES) {
    for (const old of from) {
      // If the owner already created the new name, merge: move references over and drop the old row.
      const [target] = (await db.execute(sql`select id from categories where owner_id = ${user!.id} and kind = ${kind} and name = ${to}`)).rows as any[];
      const [src] = (await db.execute(sql`select id from categories where owner_id = ${user!.id} and kind = ${kind} and name = ${old}`)).rows as any[];
      if (!src) continue;
      if (!target) {
        await db.execute(sql`update categories set name = ${to} where id = ${src.id}`);
      } else {
        await db.execute(sql`update transactions set category_id = ${target.id} where category_id = ${src.id}`);
        await db.execute(sql`
          update budgets b set category_id = ${target.id} where b.category_id = ${src.id}
            and not exists (select 1 from budgets t where t.category_id = ${target.id} and t.month = b.month and t.owner_id = b.owner_id)`);
        await db.execute(sql`delete from categories where id = ${src.id}`); // remaining duplicate budgets cascade
      }
    }
  }
  for (const { name, kind } of LEGACY_REMOVABLE) {
    await db.execute(sql`
      delete from categories c
      where c.owner_id = ${user!.id} and c.kind = ${kind} and c.name = ${name}
        and not exists (select 1 from transactions t where t.category_id = c.id)
        and not exists (select 1 from budgets b where b.category_id = c.id)`);
  }
  await db.insert(categories)
    .values(DEFAULT_CATEGORIES.map((c) => ({ ...c, ownerId: user!.id })))
    .onConflictDoNothing();
  const cats = await db.select().from(categories).where(and(eq(categories.ownerId, user!.id)));
  return { user: user!, created, categories: cats.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const email = process.env.SEED_EMAIL;
  const password = process.env.SEED_PASSWORD;
  if (!email || !password) {
    console.error("SEED_EMAIL and SEED_PASSWORD must be set");
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("SEED_PASSWORD must be at least 8 characters");
    process.exit(1);
  }
  const { db, pool } = createDb(env.databaseUrl);
  seedOwner(db, { email, password, name: process.env.SEED_NAME })
    .then((r) => console.log(`Seeded owner ${r.user.email} (${r.created ? "created" : "already existed"}), ${r.categories} categories`))
    .catch((err) => { console.error(err); process.exitCode = 1; })
    .finally(() => pool.end());
}
