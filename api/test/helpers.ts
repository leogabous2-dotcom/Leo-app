import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { seedOwner } from "../src/db/seed.js";
import { TEST_DATABASE_URL } from "./db-url.js";

export const OWNER = { email: "leo@example.com", password: "correct-horse-battery" };
export const OTHER = { email: "other@example.com", password: "another-password-123" };

export async function createTestApp() {
  process.env.NODE_ENV = "test";
  const app = await buildApp({ databaseUrl: TEST_DATABASE_URL, logger: false });
  await app.ready();
  return app;
}

export async function resetDb(app: FastifyInstance) {
  await app.db.execute(sql`truncate users cascade`);
  await seedOwner(app.db, { ...OWNER, name: "Leo" });
  await seedOwner(app.db, { ...OTHER, name: "Other" });
}

export async function login(app: FastifyInstance, who = OWNER): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: who });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === "sid");
  if (!cookie) throw new Error("no session cookie");
  return `sid=${cookie.value}`;
}

export function api(app: FastifyInstance, cookie: string) {
  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown) =>
    app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, ...(payload !== undefined ? { payload: payload as any } : {}) });
  return {
    get: (u: string) => call("GET", u),
    post: (u: string, p?: unknown) => call("POST", u, p),
    patch: (u: string, p?: unknown) => call("PATCH", u, p),
    put: (u: string, p?: unknown) => call("PUT", u, p),
    del: (u: string) => call("DELETE", u),
  };
}

export async function categoryId(app: FastifyInstance, cookie: string, name: string) {
  const res = await api(app, cookie).get("/categories?limit=200");
  const c = res.json().items.find((x: any) => x.name === name);
  if (!c) throw new Error(`category ${name} missing`);
  return c.id as string;
}
