import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { href, parseRoute } from "../app/router";
import type { Task } from "../api/types";
import { compareTasks, isOverdue, onTodayList } from "./tasks";
import {
  addDays, formatDay, formatMonthLabel, formatWeekRange, isoWeek, mondayOf, shiftInterval, stockholmDateTime, stockholmToday,
} from "./time";

function task(partial: Partial<Task> & Pick<Task, "id" | "title">): Task {
  return {
    assigneeId: null,
    description: null,
    status: "todo",
    priority: "normal",
    dueAt: null,
    allDay: true,
    completedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...partial,
  };
}

describe("Europe/Stockholm", () => {
  it("converts winter and summer wall times to UTC", () => {
    expect(stockholmDateTime("2026-12-16", "07:00").toISOString()).toBe("2026-12-16T06:00:00.000Z");
    expect(stockholmDateTime("2026-07-16", "07:00").toISOString()).toBe("2026-07-16T05:00:00.000Z");
  });

  it("treats an earlier end time as overnight on the next Stockholm day", () => {
    const span = shiftInterval("2026-12-16", "22:00", "06:00");
    expect(span.overnight).toBe(true);
    expect(span.startsAt.toISOString()).toBe("2026-12-16T21:00:00.000Z");
    expect(span.endsAt.toISOString()).toBe("2026-12-17T05:00:00.000Z");
    expect(shiftInterval("2026-12-16", "07:00", "15:00").overnight).toBe(false);
  });

  it("uses Monday-first weeks and Swedish dates", () => {
    expect(mondayOf("2026-12-16")).toBe("2026-12-14");
    expect(isoWeek("2026-12-16")).toBe(51);
    expect(formatWeekRange("2026-12-14")).toBe("14–20 dec");
    expect(formatDay("2026-12-16")).toBe("ons 16 dec");
    expect(formatMonthLabel("2026-12")).toBe("dec 2026");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("task order", () => {
  const today = "2026-12-16";
  it("puts overdue before priority, then time, with done last", () => {
    const rows = [
      task({ id: "d", title: "Klar", status: "done", dueAt: "2026-12-16T07:00:00.000Z", allDay: false, priority: "high" }),
      task({ id: "l", title: "Låg", priority: "low", dueAt: "2026-12-16T06:00:00.000Z", allDay: false }),
      task({ id: "o", title: "Sen", priority: "low", dueAt: "2026-12-15T06:00:00.000Z", allDay: false }),
      task({ id: "h", title: "Hög", priority: "high", dueAt: "2026-12-16T12:00:00.000Z", allDay: false }),
    ].sort((a, b) => compareTasks(a, b, today));
    expect(rows.map((r) => r.id)).toEqual(["o", "h", "l", "d"]);
    expect(isOverdue(rows[0]!, today)).toBe(true);
    expect(onTodayList(task({ id: "f", title: "Imorgon", dueAt: "2026-12-17T11:00:00.000Z", allDay: true }), today)).toBe(false);
  });
});

describe("routes", () => {
  const now = new Date("2026-12-16T08:00:00.000Z");
  it("round-trips the Swedish paths and drops ekonomi", () => {
    expect(parseRoute("/", "", now)).toEqual({ name: "today", date: stockholmToday(now) });
    expect(href({ name: "today", date: stockholmToday(now) }, now)).toBe("/");
    expect(parseRoute("/team", "?vy=schema&vecka=2026-12-14", now)).toEqual({ name: "team", view: "week", monday: "2026-12-14" });
    expect(href({ name: "team", view: "week", monday: "2026-12-14" }, now)).toBe("/team?vy=schema&vecka=2026-12-14");
    expect(parseRoute("/team/passmallar", "", now).name).toBe("presets");
    expect(parseRoute("/uppfoljningar", "", now)).toEqual({ name: "followups" });
    expect(parseRoute("/anteckningar", "?tag=escalation", now)).toMatchObject({ name: "notes", tag: "escalation" });
    expect(parseRoute("/ekonomi", "", now).name).toBe("today");
  });

  it("serves the same paths under the GitHub Pages base", () => {
    const base = "/Leo-app";
    expect(parseRoute("/Leo-app/", "", now, base)).toEqual({ name: "today", date: stockholmToday(now) });
    expect(parseRoute("/Leo-app/uppfoljningar", "", now, base)).toEqual({ name: "followups" });
    expect(href({ name: "today", date: stockholmToday(now) }, now, base)).toBe("/Leo-app/");
    expect(href({ name: "team", view: "agents", monday: "2026-12-14" }, now, base)).toBe("/Leo-app/team");
    expect(href({ name: "followups" }, now, base)).toBe("/Leo-app/uppfoljningar");
  });
});

describe("pwa shell", () => {
  it("ships a Swedish installable manifest and does not cache the API", () => {
    const manifest = JSON.parse(readFileSync(new URL("../../public/manifest.webmanifest", import.meta.url), "utf8"));
    expect(manifest.lang).toBe("sv");
    expect(manifest.display).toBe("standalone");
    expect(manifest.name).toMatch(/Leo/);
    expect(manifest.description).not.toMatch(/budget/i);
    expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    const sw = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
    expect(sw).toMatch(/url\.pathname === "\/api" \|\| url\.pathname\.startsWith\("\/api\/"\)/);
    const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
    expect(html).toMatch(/lang="sv"/);
    expect(html).toMatch(/href="%BASE_URL%manifest\.webmanifest"/);
    expect(sw).toMatch(/new URL\("\.\/", self\.location\)/);
    const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
    expect(css).toContain("padding-bottom: calc(88px + env(safe-area-inset-bottom))");
    expect(css).toMatch(/min-height:\s*44px/);
  });
});
