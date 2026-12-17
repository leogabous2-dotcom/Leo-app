import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";

// bigint (int8) -> number. Amounts in öre stay far below Number.MAX_SAFE_INTEGER.
pg.types.setTypeParser(20, (v) => Number(v));

/**
 * SSL from the URL's sslmode (or DATABASE_SSL):
 *  disable -> no TLS; require/prefer/allow -> TLS without certificate verification (common for managed Postgres);
 *  verify-ca / verify-full -> TLS with certificate verification. DATABASE_SSL_CA may hold a PEM CA certificate.
 */
export function sslConfig(connectionString: string): pg.PoolConfig["ssl"] {
  let mode = process.env.DATABASE_SSL ?? "";
  try { mode = new URL(connectionString).searchParams.get("sslmode") ?? mode; } catch { /* ignore */ }
  mode = mode.toLowerCase();
  if (!mode || mode === "disable") return undefined;
  const ca = process.env.DATABASE_SSL_CA;
  if (mode === "verify-ca" || mode === "verify-full") return { rejectUnauthorized: true, ...(ca ? { ca } : {}) };
  return { rejectUnauthorized: false, ...(ca ? { ca } : {}) };
}

export function createDb(connectionString: string) {
  // pg lets sslmode in the connection string override the ssl option, so strip it and map it ourselves.
  let cs = connectionString;
  try {
    const u = new URL(connectionString);
    if (u.searchParams.has("sslmode")) { u.searchParams.delete("sslmode"); cs = u.toString(); }
  } catch { /* ignore */ }
  const pool = new pg.Pool({ connectionString: cs, max: Number(process.env.DATABASE_POOL_MAX ?? 10), ssl: sslConfig(connectionString) });
  const db = drizzle(pool, { schema });
  return { pool, db };
}

export type Db = ReturnType<typeof createDb>["db"];
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;
