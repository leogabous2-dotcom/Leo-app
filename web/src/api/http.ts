import { ApiError } from "./errors";
import type { Page } from "./types";
import { t } from "../strings";

let onUnauthorized: () => void = () => {};

export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

function qs(query: Record<string, string | number | boolean | undefined | null>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === "") continue;
    u.set(k, String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : "";
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      credentials: "include",
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(t("state.loadError"), 0, "network");
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; fields?: Record<string, string> } } | null)?.error;
    const message = err?.message || (res.status === 401 ? "Du måste logga in" : t("state.saveError"));
    if (res.status === 401 && !path.endsWith("/auth/login") && !path.endsWith("/auth/me")) onUnauthorized();
    throw new ApiError(message, res.status, err?.code ?? "error", err?.fields);
  }
  return data as T;
}

export async function pages<T>(path: string, query: Record<string, string | number | boolean | undefined | null> = {}): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 25; i++) {
    const page = await request<Page<T>>(path + qs({ ...query, limit: 200, cursor }));
    items.push(...page.items);
    if (!page.nextCursor) return items;
    cursor = page.nextCursor;
  }
  return items;
}
