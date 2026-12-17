import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { env } from "../env.js";
import { hashPassword } from "../lib/password.js";
import { createDb, type DbOrTx } from "./client.js";
import { checklistItems, checklists, users, workAreas } from "./schema.js";

/** Default work areas (arbetsområden), seeded only when the owner has none. Editable afterwards. */
export const DEFAULT_WORK_AREAS = ["Telefon", "Chatt", "Mejl", "Back office"];

export async function seedDefaultWorkAreas(db: DbOrTx, ownerId: string): Promise<number> {
  const [existing] = await db.select({ id: workAreas.id }).from(workAreas).where(eq(workAreas.ownerId, ownerId)).limit(1);
  if (existing) return 0;
  const rows = await db.insert(workAreas)
    .values(DEFAULT_WORK_AREAS.map((name, i) => ({ ownerId, name, minStaff: 1, sortOrder: i + 1 })))
    .onConflictDoNothing()
    .returning({ id: workAreas.id });
  return rows.length;
}

/** Default daily checklists, seeded only when the owner has none. Editable afterwards. */
export const DEFAULT_CHECKLISTS: { name: string; items: string[] }[] = [
  { name: "Morgonmöte", items: ["Kolla kö och SLA", "Gå igenom dagens frånvaro", "Stäm av öppna eskaleringar"] },
  { name: "Skiftöverlämning", items: ["Sammanfatta öppna eskaleringar", "Notera frånvaro för nästa pass", "Skicka överlämning till nästa teamledare"] },
];

export async function seedDefaultChecklists(db: DbOrTx, ownerId: string): Promise<number> {
  const [existing] = await db.select({ id: checklists.id }).from(checklists).where(eq(checklists.ownerId, ownerId)).limit(1);
  if (existing) return 0;
  let n = 0;
  for (const [i, def] of DEFAULT_CHECKLISTS.entries()) {
    const [row] = await db.insert(checklists).values({ ownerId, name: def.name, sortOrder: i + 1 }).onConflictDoNothing().returning();
    if (!row) continue;
    await db.insert(checklistItems).values(def.items.map((label, j) => ({ checklistId: row.id, label, sortOrder: j + 1 })));
    n++;
  }
  return n;
}

/** Idempotent: creates Leo's owner user if missing. Never changes an existing password. Seeds default work areas and checklists if the owner has none. */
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
  const workAreasSeeded = await seedDefaultWorkAreas(db, user!.id);
  const checklistsSeeded = await seedDefaultChecklists(db, user!.id);
  return { user: user!, created, workAreasSeeded, checklistsSeeded };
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
    .then((r) => console.log(`Seeded owner ${r.user.email} (${r.created ? "created" : "already existed"}), ${r.workAreasSeeded} work areas, ${r.checklistsSeeded} checklists added`))
    .catch((err) => { console.error(err); process.exitCode = 1; })
    .finally(() => pool.end());
}
