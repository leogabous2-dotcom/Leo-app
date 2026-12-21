import type { NoteTag } from "../api/types";
import { mondayOf, stockholmToday } from "../lib/time";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTE_TAGS = new Set<NoteTag>(["one_on_one", "coaching", "escalation", "handover"]);

export type TeamView = "agents" | "areas" | "week" | "absences" | "skills";

export type Route =
  | { name: "today"; date: string }
  | { name: "team"; view: TeamView; monday: string }
  | { name: "employee"; id: string }
  | { name: "presets" }
  | { name: "followups"; view?: "followups" | "incidents" | "trends"; incidentId?: string; trendId?: string }
  | { name: "notes"; employeeId?: string; workAreaId?: string; tag?: NoteTag; view?: "notes" | "replies" | "contacts"; contactId?: string }
  | { name: "note"; id: string; employeeId?: string; workAreaId?: string; tag?: NoteTag };

/** Vite base without the trailing slash. Empty when the app is served at `/`. */
export function appBase(): string {
  const raw = import.meta.env.BASE_URL;
  if (!raw || raw === "/") return "";
  return raw.endsWith("/") ? raw.slice(0, -1) : raw;
}

function stripBase(pathname: string, base: string): string {
  if (!base) return pathname;
  if (pathname === base || pathname === `${base}/`) return "/";
  if (pathname.startsWith(`${base}/`)) return pathname.slice(base.length) || "/";
  return pathname;
}

function noteTag(value: string | null): NoteTag | undefined {
  if (value && NOTE_TAGS.has(value as NoteTag)) return value as NoteTag;
  return undefined;
}

function teamView(value: string | null): TeamView {
  if (value === "omraden") return "areas";
  if (value === "schema") return "week";
  if (value === "franvaro") return "absences";
  if (value === "kompetens") return "skills";
  return "agents";
}

export function parseRoute(pathname: string, search = "", now = new Date(), base = appBase()): Route {
  const params = new URLSearchParams(search);
  const parts = (stripBase(pathname, base).replace(/\/+$/, "") || "/").split("/").filter(Boolean);
  const today = stockholmToday(now);
  const monday = params.get("vecka") || mondayOf(today);
  const employeeId = params.get("anstalld") || undefined;
  const workAreaId = params.get("omrade") || undefined;
  const tag = noteTag(params.get("tag"));
  const head = parts[0];
  if (head === "team") {
    if (parts[1] === "vecka") return { name: "team", view: "week", monday };
    if (parts[1] === "passmallar") return { name: "presets" };
    if (parts[1] && UUID.test(parts[1])) return { name: "employee", id: parts[1] };
    return { name: "team", view: teamView(params.get("vy")), monday };
  }
  if (head === "uppfoljningar") {
    const view = params.get("vy") === "driftlogg" ? "incidents" as const : params.get("vy") === "kundtrender" ? "trends" as const : undefined;
    return {
      name: "followups",
      ...(view ? { view } : {}),
      ...(params.get("storning") ? { incidentId: params.get("storning") ?? undefined } : {}),
      ...(params.get("trend") ? { trendId: params.get("trend") ?? undefined } : {}),
    };
  }
  if (head === "anteckningar") {
    const link = { ...(employeeId ? { employeeId } : {}), ...(workAreaId ? { workAreaId } : {}), ...(tag ? { tag } : {}) };
    if (parts[1] === "ny") return { name: "note", id: "new", ...link };
    if (parts[1]) return { name: "note", id: parts[1], ...link };
    const view = params.get("vy") === "snabbsvar" ? "replies" as const : params.get("vy") === "kontakter" ? "contacts" as const : undefined;
    return {
      name: "notes",
      ...link,
      ...(view ? { view } : {}),
      ...(params.get("kontakt") ? { contactId: params.get("kontakt") ?? undefined } : {}),
    };
  }
  return { name: "today", date: params.get("datum") || today };
}

function q(params: Record<string, string | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : "";
}

export function href(route: Route, now = new Date(), base = appBase()): string {
  const path = hrefPath(route, now);
  if (!base) return path;
  if (path === "/") return `${base}/`;
  if (path.startsWith("/?")) return `${base}/${path.slice(1)}`;
  return `${base}${path}`;
}

function hrefPath(route: Route, now: Date): string {
  switch (route.name) {
    case "today":
      return route.date === stockholmToday(now) ? "/" : `/?datum=${route.date}`;
    case "team": {
      if (route.view === "week") return `/team?vy=schema&vecka=${route.monday}`;
      if (route.view === "areas") return "/team?vy=omraden";
      if (route.view === "absences") return "/team?vy=franvaro";
      if (route.view === "skills") return "/team?vy=kompetens";
      return "/team";
    }
    case "employee":
      return `/team/${route.id}`;
    case "presets":
      return "/team/passmallar";
    case "followups":
      return "/uppfoljningar" + q({
        vy: route.view === "incidents" ? "driftlogg" : route.view === "trends" ? "kundtrender" : undefined,
        storning: route.incidentId,
        trend: route.trendId,
      });
    case "notes":
      return "/anteckningar" + q({
        anstalld: route.employeeId,
        omrade: route.workAreaId,
        tag: route.tag,
        vy: route.view === "replies" ? "snabbsvar" : route.view === "contacts" ? "kontakter" : undefined,
        kontakt: route.contactId,
      });
    case "note":
      return `/anteckningar/${route.id}` + q({ anstalld: route.employeeId, omrade: route.workAreaId, tag: route.tag });
  }
}

export function parentOf(route: Route, now = new Date()): Route {
  const monday = mondayOf(stockholmToday(now));
  switch (route.name) {
    case "employee":
      return { name: "team", view: "agents", monday };
    case "presets":
      return { name: "team", view: "week", monday };
    case "note":
      return {
        name: "notes",
        ...(route.employeeId ? { employeeId: route.employeeId } : {}),
        ...(route.workAreaId ? { workAreaId: route.workAreaId } : {}),
        ...(route.tag ? { tag: route.tag } : {}),
      };
    default:
      return route;
  }
}

export function isTabRoute(route: Route): boolean {
  return route.name === "today" || route.name === "team" || route.name === "followups" || route.name === "notes";
}

export function tabOf(route: Route): "today" | "team" | "followups" | "notes" | null {
  if (route.name === "today") return "today";
  if (route.name === "team" || route.name === "employee" || route.name === "presets") return "team";
  if (route.name === "followups") return "followups";
  if (route.name === "notes" || route.name === "note") return "notes";
  return null;
}
