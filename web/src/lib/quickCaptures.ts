import type { QuickCapture } from "../api/types";

export function inboxCaptures(rows: QuickCapture[]): QuickCapture[] {
  return rows
    .filter((row) => row.status === "inbox")
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export function inboxCount(rows: QuickCapture[]): number {
  return rows.filter((row) => row.status === "inbox").length;
}
