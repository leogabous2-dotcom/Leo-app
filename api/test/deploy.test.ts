import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { seedOwner } from "../src/db/seed.js";
import { TEST_DATABASE_URL } from "./db-url.js";
import { login, OWNER, resetDb, createTestApp, api } from "./helpers.js";

let dir: string;
let app: FastifyInstance;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "leo-web-dist-"));
  mkdirSync(path.join(dir, "assets"));
  writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>Leo</title><div id=root></div>");
  writeFileSync(path.join(dir, "assets", "index-Bq1x9Zk2.js"), "console.log('app')");
  writeFileSync(path.join(dir, "sw.js"), "// service worker");
  writeFileSync(path.join(dir, "manifest.webmanifest"), "{}");
  app = await buildApp({ databaseUrl: TEST_DATABASE_URL, webDistDir: dir });
  await app.ready();
});
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });

const html = { accept: "text/html,application/xhtml+xml" };

describe("same-origin static serving (WEB_DIST_DIR)", () => {
  it("serves index.html at / with no-cache", async () => {
    const r = await app.inject({ method: "GET", url: "/", headers: html });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain("<div id=root>");
    expect(r.headers["cache-control"]).toBe("no-cache");
  });

  it("serves hashed assets as immutable and the service worker with no-cache", async () => {
    const a = await app.inject({ method: "GET", url: "/assets/index-Bq1x9Zk2.js" });
    expect(a.statusCode).toBe(200);
    expect(a.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    const sw = await app.inject({ method: "GET", url: "/sw.js" });
    expect(sw.statusCode).toBe(200);
    expect(sw.headers["cache-control"]).toBe("no-cache");
    expect((await app.inject({ method: "GET", url: "/manifest.webmanifest" })).headers["cache-control"]).toBe("no-cache");
  });

  it("falls back to index.html for client-side routes", async () => {
    for (const url of ["/team", "/money/transactions", "/notes"]) {
      const r = await app.inject({ method: "GET", url, headers: html });
      expect(r.statusCode).toBe(200);
      expect(r.headers["content-type"]).toMatch(/text\/html/);
      expect(r.headers["cache-control"]).toBe("no-cache");
      expect(r.body).toContain("id=root");
    }
  });

  it("does not fall back for /api, /health or missing files", async () => {
    const missingApi = await app.inject({ method: "GET", url: "/api/v1/does-not-exist", headers: html });
    expect(missingApi.statusCode).toBe(404);
    expect(missingApi.json().error.code).toBe("not_found");
    const unauth = await app.inject({ method: "GET", url: "/api/v1/tasks" });
    expect(unauth.statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/health" })).json()).toEqual({ status: "ok" });
    const missingAsset = await app.inject({ method: "GET", url: "/assets/missing-12345678.js" });
    expect(missingAsset.statusCode).toBe(404);
    expect(missingAsset.headers["content-type"]).toMatch(/application\/json/);
  });
});

describe("Swedish error messages", () => {
  it("keeps English codes and returns Swedish messages", async () => {
    const unauth = await app.inject({ method: "GET", url: "/api/v1/auth/me" });
    expect(unauth.json().error).toEqual({ code: "unauthorized", message: "Du måste logga in" });
    const bad = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "nope", password: "" } });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.code).toBe("validation_error");
    expect(bad.json().error.message).toBe("Valideringen misslyckades");
    expect(bad.json().error.fields.email).toMatch(/e-postadress/);
    const wrong = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "nobody@example.com", password: "x" } });
    expect(wrong.json().error).toEqual({ code: "invalid_credentials", message: "Fel e-postadress eller lösenord" });
  });
});

describe("Swedish seed categories", () => {
  it("renames English defaults in place, keeping transactions, and removes unused Räkningar", async () => {
    await resetDb(app);
    const cookie = await login(app);
    const a = api(app, cookie);
    const owner = ((await app.db.execute(sql`select id from users where email = ${OWNER.email}`)).rows[0] as any).id;
    // Simulate a database seeded with the English list plus the old leftover.
    await app.db.execute(sql`delete from categories where owner_id = ${owner}`);
    for (const [name, kind] of [["Groceries", "expense"], ["Eating out", "expense"], ["Transport", "expense"], ["Housing", "expense"],
      ["Health", "expense"], ["Fun", "expense"], ["Other", "expense"], ["Räkningar", "expense"], ["Salary", "income"]]) {
      await app.db.execute(sql`insert into categories (owner_id, name, kind) values (${owner}, ${name}, ${kind})`);
    }
    const groceries = ((await app.db.execute(sql`select id from categories where owner_id = ${owner} and name = 'Groceries'`)).rows[0] as any).id;
    await app.db.execute(sql`insert into transactions (owner_id, category_id, kind, amount_minor, occurred_on) values (${owner}, ${groceries}, 'expense', 5000, '2026-12-01')`);

    await seedOwner(app.db, OWNER);
    await seedOwner(app.db, OWNER); // idempotent

    const items = (await a.get("/categories?limit=200")).json().items;
    expect(items.filter((c: any) => c.kind === "expense").map((c: any) => c.name).sort())
      .toEqual(["Mat", "Restaurang", "Transport", "Boende", "Hälsa", "Nöje", "Övrigt"].sort());
    expect(items.filter((c: any) => c.kind === "income").map((c: any) => c.name)).toEqual(["Lön"]);
    const tx = (await a.get("/transactions")).json().items;
    expect(tx[0].categoryId).toBe(groceries);
    expect(items.find((c: any) => c.id === groceries).name).toBe("Mat");
  });

  it("keeps Räkningar if transactions use it", async () => {
    await resetDb(app);
    const owner = ((await app.db.execute(sql`select id from users where email = ${OWNER.email}`)).rows[0] as any).id;
    const [r] = (await app.db.execute(sql`insert into categories (owner_id, name, kind) values (${owner}, 'Räkningar', 'expense') returning id`)).rows as any[];
    await app.db.execute(sql`insert into transactions (owner_id, category_id, kind, amount_minor, occurred_on) values (${owner}, ${r.id}, 'expense', 100, '2026-12-01')`);
    await seedOwner(app.db, OWNER);
    const names = ((await app.db.execute(sql`select name from categories where owner_id = ${owner}`)).rows as any[]).map((x) => x.name);
    expect(names).toContain("Räkningar");
  });
});
void createTestApp;
