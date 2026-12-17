import { existsSync, statSync } from "node:fs";
import path from "node:path";

// Load .env if present (Node 20.12+ has process.loadEnvFile). Real env vars win.
// In containers there is no .env file; everything comes from the environment.
if (existsSync(".env") && typeof process.loadEnvFile === "function") {
  const before = { ...process.env };
  process.loadEnvFile(".env");
  Object.assign(process.env, before);
}

function bool(v: string | undefined): boolean | undefined {
  if (v === undefined || v === "") return undefined;
  if (["1", "true", "yes", "on"].includes(v.toLowerCase())) return true;
  if (["0", "false", "no", "off"].includes(v.toLowerCase())) return false;
  throw new Error(`Invalid boolean value "${v}"`);
}

/** TRUST_PROXY: unset => trust proxy in production only; "true"/"false"; a hop count; or a comma-separated list of trusted IPs/CIDRs. */
function trustProxy(v: string | undefined, isProd: boolean): boolean | number | string {
  if (v === undefined || v === "") return isProd;
  const b = ["true", "false", "1", "0", "yes", "no"].includes(v.toLowerCase()) ? bool(v) : undefined;
  if (b !== undefined) return b;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

const nodeEnv = process.env.NODE_ENV ?? "development";
const isProd = nodeEnv === "production";

export const env = {
  nodeEnv,
  isProd,
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? "0.0.0.0",
  databaseUrl: process.env.DATABASE_URL ?? (isProd ? "" : "postgres://postgres:postgres@localhost:5432/leo_app"),
  sessionSecret: process.env.SESSION_SECRET ?? "",
  sessionTtlDays: Number(process.env.SESSION_TTL_DAYS ?? 30),
  sessionAbsoluteDays: Number(process.env.SESSION_ABSOLUTE_DAYS ?? 90),
  corsOrigin: process.env.CORS_ORIGIN ?? "",
  corsOrigins: (process.env.CORS_ORIGIN ?? "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean),
  trustProxy: trustProxy(process.env.TRUST_PROXY, isProd),
  cookieSecure: bool(process.env.COOKIE_SECURE) ?? isProd,
  webDistDir: process.env.WEB_DIST_DIR ? path.resolve(process.env.WEB_DIST_DIR) : "",
  logLevel: process.env.LOG_LEVEL ?? "info",
};

const WEAK_SECRETS = /^(change-?me|secret|password|dev-only)/i;

/** Returns a list of configuration problems. In production any problem stops startup. */
export function configProblems(): string[] {
  const p: string[] = [];
  if (!Number.isInteger(env.port) || env.port < 1 || env.port > 65535) p.push("PORT must be an integer between 1 and 65535");
  if (env.isProd) {
    if (!process.env.DATABASE_URL) p.push("DATABASE_URL must be set in production");
    if (env.sessionSecret.length < 32) p.push("SESSION_SECRET must be set to at least 32 random characters in production");
    else if (WEAK_SECRETS.test(env.sessionSecret)) p.push("SESSION_SECRET looks like a placeholder; generate one with: openssl rand -hex 32");
    if (env.corsOrigins.includes("*")) p.push("CORS_ORIGIN must list explicit origins, not *, because cookies are sent with credentials");
    for (const o of env.corsOrigins) {
      if (!/^https:\/\//.test(o)) p.push(`CORS_ORIGIN entry "${o}" must start with https:// in production`);
    }
    if (!env.cookieSecure) p.push("COOKIE_SECURE=false is not allowed in production");
    if (process.env.SEED_ON_START && ["1", "true", "yes"].includes(process.env.SEED_ON_START.toLowerCase())) {
      if (!process.env.SEED_EMAIL || !process.env.SEED_PASSWORD) p.push("SEED_ON_START requires SEED_EMAIL and SEED_PASSWORD");
      else if (process.env.SEED_PASSWORD.length < 12) p.push("SEED_PASSWORD must be at least 12 characters in production");
    }
  }
  if (env.databaseUrl && !/^postgres(ql)?:\/\//.test(env.databaseUrl)) p.push("DATABASE_URL must be a postgres:// or postgresql:// URL");
  if (env.webDistDir) {
    try {
      if (!statSync(env.webDistDir).isDirectory()) p.push(`WEB_DIST_DIR ${env.webDistDir} is not a directory`);
      else if (!existsSync(path.join(env.webDistDir, "index.html"))) p.push(`WEB_DIST_DIR ${env.webDistDir} has no index.html`);
    } catch {
      p.push(`WEB_DIST_DIR ${env.webDistDir} does not exist`);
    }
  }
  return p;
}

export function assertConfig(log: (m: string) => void = console.error) {
  const problems = configProblems();
  if (!problems.length) return;
  for (const m of problems) log(`Config error: ${m}`);
  if (env.isProd || problems.some((m) => m.startsWith("WEB_DIST_DIR"))) {
    throw new Error("Refusing to start with an invalid configuration");
  }
}

export function sessionSecret(): string {
  if (env.sessionSecret.length >= 32) return env.sessionSecret;
  return "dev-only-insecure-session-secret-change-me";
}
