// Container/production entrypoint: validate config, run migrations, optionally seed, then start the server.
import { assertConfig, env } from "./env.js";
import { runMigrations } from "./db/migrate.js";
import { createDb } from "./db/client.js";
import { seedOwner } from "./db/seed.js";

assertConfig();

// Retry migrations briefly so the API can start alongside a Postgres container that is still booting.
const attempts = Number(process.env.MIGRATE_RETRIES ?? 10);
for (let i = 1; ; i++) {
  try {
    await runMigrations(env.databaseUrl);
    console.log("Migrations applied");
    break;
  } catch (err) {
    if (i >= attempts) { console.error("Migration failed", err); process.exit(1); }
    console.warn(`Migration attempt ${i} failed, retrying in 3s`);
    await new Promise((r) => setTimeout(r, 3000));
  }
}

// SEED_ON_START=true seeds the owner from SEED_EMAIL/SEED_PASSWORD. Idempotent: safe on every restart.
if (["1", "true", "yes"].includes((process.env.SEED_ON_START ?? "").toLowerCase())) {
  const email = process.env.SEED_EMAIL;
  const password = process.env.SEED_PASSWORD;
  if (!email || !password) { console.error("SEED_ON_START requires SEED_EMAIL and SEED_PASSWORD"); process.exit(1); }
  const { db, pool } = createDb(env.databaseUrl);
  try {
    const r = await seedOwner(db, { email, password, name: process.env.SEED_NAME });
    console.log(`Seed: owner ${r.user.email} ${r.created ? "created" : "already existed"}, ${r.categories} categories`);
  } finally {
    await pool.end();
  }
}

await import("./server.js");
