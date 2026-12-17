import { mondayOf, stockholmMonth, stockholmToday } from "../lib/time";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

export type Route =
  | { name: "today"; date: string }
  | { name: "team" }
  | { name: "week"; monday: string }
  | { name: "employee"; id: string }
  | { name: "presets" }
  | { name: "notes"; employeeId?: string; taskId?: string }
  | { name: "note"; id: string; employeeId?: string; taskId?: string }
  | { name: "money"; month: string }
  | { name: "budgets"; month: string }
  | { name: "categories"; month: string }
  | { name: "transactions"; month: string };

export function parseRoute(pathname: string, search = "", now = new Date(), base = appBase()): Route {
  const params = new URLSearchParams(search);
  const parts = (stripBase(pathname, base).replace(/\/+$/, "") || "/").split("/").filter(Boolean);
  const today = stockholmToday(now);
  const month = params.get("manad") || stockholmMonth(now);
  const head = parts[0];
  if (head === "team") {
    if (parts[1] === "vecka") return { name: "week", monday: params.get("vecka") || mondayOf(today) };
    if (parts[1] === "passmallar") return { name: "presets" };
    if (parts[1] && UUID.test(parts[1])) return { name: "employee", id: parts[1] };
    return { name: "team" };
  }
  if (head === "anteckningar") {
    const employeeId = params.get("anstalld") || undefined;
    const taskId = params.get("uppgift") || undefined;
    if (parts[1] === "ny") return { name: "note", id: "new", ...(employeeId ? { employeeId } : {}), ...(taskId ? { taskId } : {}) };
    if (parts[1]) return { name: "note", id: parts[1], ...(employeeId ? { employeeId } : {}), ...(taskId ? { taskId } : {}) };
    return { name: "notes", ...(employeeId ? { employeeId } : {}), ...(taskId ? { taskId } : {}) };
  }
  if (head === "ekonomi") {
    if (parts[1] === "budgetar") return { name: "budgets", month };
    if (parts[1] === "kategorier") return { name: "categories", month };
    if (parts[1] === "transaktioner") return { name: "transactions", month };
    return { name: "money", month };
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
    case "team":
      return "/team";
    case "week":
      return `/team/vecka?vecka=${route.monday}`;
    case "employee":
      return `/team/${route.id}`;
    case "presets":
      return "/team/passmallar";
    case "notes":
      return "/anteckningar" + q({ anstalld: route.employeeId, uppgift: route.taskId });
    case "note":
      return `/anteckningar/${route.id}` + q({ anstalld: route.employeeId, uppgift: route.taskId });
    case "money":
      return `/ekonomi?manad=${route.month}`;
    case "budgets":
      return `/ekonomi/budgetar?manad=${route.month}`;
    case "categories":
      return `/ekonomi/kategorier?manad=${route.month}`;
    case "transactions":
      return `/ekonomi/transaktioner?manad=${route.month}`;
  }
}

export function parentOf(route: Route, now = new Date()): Route {
  const month = stockholmMonth(now);
  switch (route.name) {
    case "employee":
    case "presets":
    case "week":
      return { name: "team" };
    case "note":
      return {
        name: "notes",
        ...(route.employeeId ? { employeeId: route.employeeId } : {}),
        ...(route.taskId ? { taskId: route.taskId } : {}),
      };
    case "budgets":
    case "transactions":
      return { name: "money", month: route.month };
    case "categories":
      return { name: "budgets", month: route.month || month };
    default:
      return route;
  }
}

export function isTabRoute(route: Route): boolean {
  return route.name === "today" || route.name === "team" || route.name === "week" || route.name === "notes" || route.name === "money";
}

export function tabOf(route: Route): "today" | "team" | "notes" | "money" | null {
  if (route.name === "today") return "today";
  if (route.name === "team" || route.name === "week" || route.name === "employee" || route.name === "presets") return "team";
  if (route.name === "notes" || route.name === "note") return "notes";
  if (route.name === "money" || route.name === "budgets" || route.name === "categories" || route.name === "transactions") return "money";
  return null;
}
