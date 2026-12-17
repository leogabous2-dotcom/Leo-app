import pg from "pg";
import { runMigrations } from "../src/db/migrate.js";
import { TEST_DATABASE_URL } from "./db-url.js";

export default async function setup() {
  const url = new URL(TEST_DATABASE_URL);
  const dbName = url.pathname.slice(1);
  const admin = new URL(TEST_DATABASE_URL);
  admin.pathname = "/postgres";
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  const { rowCount } = await client.query("select 1 from pg_database where datname = $1", [dbName]);
  if (!rowCount) await client.query(`create database "${dbName.replace(/"/g, "")}"`);
  await client.end();

  // Fresh schema each run, then apply the real migrations.
  const db = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await db.connect();
  await db.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await db.end();
  await runMigrations(TEST_DATABASE_URL);
}
