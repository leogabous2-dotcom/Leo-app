import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { api, createTestApp, login, OTHER, OWNER, resetDb } from "./helpers.js";

let app: FastifyInstance;
let cookie: string;
beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app); cookie = await login(app); });
const a = (c = cookie) => api(app, c);
const me = (c: string) => app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie: c } });
const tokenOf = (c: string) => c.replace(/^sid=/, "");

describe("server-side sessions", () => {
  it("stores only the SHA-256 of the cookie token", async () => {
    const token = tokenOf(cookie);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    const rows = (await app.db.execute(sql`select token_hash, user_agent, expires_at, created_at from sessions`)).rows as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(rows[0].token_hash).not.toBe(token);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("a copied cookie stops working after logout", async () => {
    const copied = cookie;
    expect((await me(copied)).statusCode).toBe(200);
    const out = await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: { cookie: copied } });
    expect(out.statusCode).toBe(204);
    const after = await me(copied);
    expect(after.statusCode).toBe(401);
    expect(after.json().error.code).toBe("unauthorized");
    expect((await a(copied).get("/transactions")).statusCode).toBe(401);
    const [row] = (await app.db.execute(sql`select revoked_at from sessions`)).rows as any[];
    expect(row.revoked_at).not.toBeNull();
  });

  it("rotates the token on login: the session presented at login is revoked", async () => {
    const old = cookie;
    const res = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: OWNER, headers: { cookie: old } });
    expect(res.statusCode).toBe(200);
    const fresh = `sid=${res.cookies.find((c) => c.name === "sid")!.value}`;
    expect(fresh).not.toBe(old);
    expect((await me(old)).statusCode).toBe(401);
    expect((await me(fresh)).statusCode).toBe(200);
  });

  it("logout-all revokes every session of the user but not other users'", async () => {
    const second = await login(app);
    const third = await login(app);
    const other = await login(app, OTHER);
    expect((await me(second)).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/logout-all" })).statusCode).toBe(401);
    const res = await app.inject({ method: "POST", url: "/api/v1/auth/logout-all", headers: { cookie: second } });
    expect(res.statusCode).toBe(204);
    for (const c of [cookie, second, third]) expect((await me(c)).statusCode).toBe(401);
    expect((await me(other)).statusCode).toBe(200);
  });

  it("returns 401 for a session past its sliding expiry", async () => {
    await app.db.execute(sql`update sessions set expires_at = now() - interval '1 minute'`);
    expect((await me(cookie)).statusCode).toBe(401);
  });

  it("returns 401 past the 90-day absolute cap even if recently active", async () => {
    await app.db.execute(sql`update sessions set created_at = now() - interval '91 days', expires_at = now() + interval '10 days'`);
    expect((await me(cookie)).statusCode).toBe(401);
  });

  it("slides the expiry on activity, capped at created_at + 90 days", async () => {
    await app.db.execute(sql`update sessions set last_seen_at = now() - interval '5 days', expires_at = now() + interval '1 day'`);
    expect((await me(cookie)).statusCode).toBe(200);
    let [row] = (await app.db.execute(sql`select expires_at, last_seen_at from sessions`)).rows as any[];
    const days = (new Date(row.expires_at).getTime() - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);

    await app.db.execute(sql`update sessions set created_at = now() - interval '80 days', last_seen_at = now() - interval '1 day'`);
    expect((await me(cookie)).statusCode).toBe(200);
    [row] = (await app.db.execute(sql`select expires_at, created_at from sessions`)).rows as any[];
    const cap = new Date(row.created_at).getTime() + 90 * 86400_000;
    expect(Math.abs(new Date(row.expires_at).getTime() - cap)).toBeLessThan(5000);
  });

  it("rejects a forged or unknown token", async () => {
    expect((await me("sid=" + Buffer.alloc(32, 7).toString("base64url"))).statusCode).toBe(401);
  });
});

describe("all-day tasks", () => {
  it("stores a date-only dueAt as Stockholm midnight and /today treats it as due that whole day", async () => {
    const c = await a().post("/tasks", { title: "All day 16th", allDay: true, dueAt: "2026-12-16" });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ allDay: true, dueAt: "2026-12-15T23:00:00.000Z" });
    const summer = (await a().post("/tasks", { title: "All day Jul 1", allDay: true, dueAt: "2026-07-01" })).json();
    expect(summer.dueAt).toBe("2026-06-30T22:00:00.000Z");
    const timed = (await a().post("/tasks", { title: "Timed 15th", dueAt: "2026-12-15T22:30:00Z" })).json(); // 23:30 local 15th
    expect(timed.allDay).toBe(false);

    const d16 = (await a().get("/today?date=2026-12-16")).json();
    expect(d16.tasksDue.map((t: any) => t.title)).toEqual(["All day 16th"]);
    expect(d16.overdueTasks.map((t: any) => t.title)).toEqual(["All day Jul 1", "Timed 15th"]);
    const d17 = (await a().get("/today?date=2026-12-17")).json();
    expect(d17.tasksDue).toHaveLength(0);
    expect(d17.overdueTasks.map((t: any) => t.title)).toEqual(["All day Jul 1", "Timed 15th", "All day 16th"]);
    const d15 = (await a().get("/today?date=2026-12-15")).json();
    expect(d15.overdueTasks.map((t: any) => t.title)).toEqual(["All day Jul 1"]);
    const jul1 = (await a().get("/today?date=2026-07-01")).json();
    expect(jul1.tasksDue.map((t: any) => t.title)).toEqual(["All day Jul 1"]);
    expect((await a().get("/today?date=2026-07-02")).json().overdueTasks.map((t: any) => t.title)).toEqual(["All day Jul 1"]);

    // date range filters include all-day tasks on that day
    expect((await a().get("/tasks?dueFrom=2026-12-16&dueTo=2026-12-16")).json().items.map((t: any) => t.title)).toEqual(["All day 16th"]);
  });

  it("validates the dueAt format against allDay and supports switching", async () => {
    expect((await a().post("/tasks", { title: "x", allDay: true, dueAt: "2026-12-16T10:00:00Z" })).statusCode).toBe(422);
    expect((await a().post("/tasks", { title: "x", dueAt: "2026-12-16" })).statusCode).toBe(422);

    const t = (await a().post("/tasks", { title: "Switch", dueAt: "2026-12-16T14:00:00Z" })).json();
    const toAllDay = await a().patch(`/tasks/${t.id}`, { allDay: true });
    expect(toAllDay.json()).toMatchObject({ allDay: true, dueAt: "2026-12-15T23:00:00.000Z" });
    expect((await a().patch(`/tasks/${t.id}`, { dueAt: "2026-12-18T09:00:00Z" })).statusCode).toBe(422);
    const moved = await a().patch(`/tasks/${t.id}`, { dueAt: "2026-12-18" });
    expect(moved.json().dueAt).toBe("2026-12-17T23:00:00.000Z");
    const toTimed = await a().patch(`/tasks/${t.id}`, { allDay: false, dueAt: "2026-12-18T09:00:00Z" });
    expect(toTimed.json()).toMatchObject({ allDay: false, dueAt: "2026-12-18T09:00:00.000Z" });
    const cleared = await a().patch(`/tasks/${t.id}`, { dueAt: null });
    expect(cleared.json().dueAt).toBeNull();
  });
});

describe("shift templates", () => {
  it("starts empty (nothing seeded) and supports CRUD", async () => {
    expect((await a().get("/shift-templates")).json()).toEqual({ items: [], nextCursor: null });
    const c = await a().post("/shift-templates", { name: "Morning", startTime: "07:00", endTime: "15:00", location: "Kitchen" });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ name: "Morning", startTime: "07:00:00", endTime: "15:00:00", overnight: false, location: "Kitchen" });
    const night = await a().post("/shift-templates", { name: "Night", startTime: "22:00", endTime: "06:00" });
    expect(night.json()).toMatchObject({ overnight: true, location: null });

    const list = (await a().get("/shift-templates")).json().items;
    expect(list.map((t: any) => t.name)).toEqual(["Morning", "Night"]);

    const p = await a().patch(`/shift-templates/${c.json().id}`, { endTime: "16:30", location: null });
    expect(p.json()).toMatchObject({ endTime: "16:30:00", location: null, name: "Morning" });
    expect((await a().patch(`/shift-templates/${c.json().id}`, { startTime: "25:00" })).statusCode).toBe(422);

    expect((await a().del(`/shift-templates/${c.json().id}`)).statusCode).toBe(204);
    expect((await a().del(`/shift-templates/${c.json().id}`)).statusCode).toBe(404);
    expect((await a().get("/shift-templates")).json().items).toHaveLength(1);
  });

  it("is scoped by owner and requires auth", async () => {
    const mine = (await a().post("/shift-templates", { name: "Mine", startTime: "08:00", endTime: "12:00" })).json();
    const other = api(app, await login(app, OTHER));
    expect((await other.get("/shift-templates")).json().items).toHaveLength(0);
    expect((await other.patch(`/shift-templates/${mine.id}`, { name: "Stolen" })).statusCode).toBe(404);
    expect((await other.del(`/shift-templates/${mine.id}`)).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/v1/shift-templates" })).statusCode).toBe(401);
  });
});
