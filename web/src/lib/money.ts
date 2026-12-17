/** SEK formatting from integer öre (amountMinor). */

const NBSP = "\u00a0";

export function formatSek(minor: number): string {
  const sign = minor < 0 ? "−" : "";
  const abs = Math.abs(Math.trunc(minor));
  const ore = abs % 100;
  const kronor = Math.trunc(abs / 100);
  const grouped = new Intl.NumberFormat("sv-SE").format(kronor).replace(/[\u00a0\u202f]/g, NBSP);
  const num = ore === 0 ? grouped : `${grouped},${String(ore).padStart(2, "0")}`;
  return `${sign}${num} kr`;
}

export function formatSignedAmount(kind: "income" | "expense", minor: number): string {
  const body = formatSek(minor);
  return kind === "income" ? `+${body}` : `−${body.replace(/^−/, "")}`;
}

/** Parse a Swedish keypad amount ("1 250,50") to öre. Empty, zero and >2 decimals are rejected. */
export function parseAmountToMinor(input: string): number | null {
  const cleaned = input.replace(/[\s\u00a0\u202f]/g, "").replace(".", ",");
  if (!/^\d+(,\d{0,2})?$/.test(cleaned)) return null;
  const [kr, ore = ""] = cleaned.split(",");
  if (kr === undefined) return null;
  const minor = Number(kr) * 100 + Number(ore.padEnd(2, "0") || "0");
  if (!Number.isSafeInteger(minor) || minor <= 0) return null;
  return minor;
}

export function minorToInput(minor: number): string {
  const abs = Math.abs(Math.trunc(minor));
  const ore = abs % 100;
  const kr = Math.trunc(abs / 100);
  return ore === 0 ? String(kr) : `${kr},${String(ore).padStart(2, "0")}`;
}

export function pushAmountKey(current: string, key: string): string {
  if (key === ",") {
    if (current.includes(",")) return current;
    return (current || "0") + ",";
  }
  if (!/^\d$/.test(key)) return current;
  const [kr, ore] = current.split(",");
  if (ore !== undefined) {
    if (ore.length >= 2) return current;
    return `${kr},${ore}${key}`;
  }
  const next = (kr === "0" ? "" : kr ?? "") + key;
  if (next.length > 7) return current;
  return next.replace(/^0+(\d)/, "$1");
}

export function popAmountKey(current: string): string {
  return current.slice(0, -1);
}

export function percent(spent: number, limit: number): number {
  if (limit <= 0) return spent > 0 ? 100 : 0;
  return Math.round((spent / limit) * 100);
}

export type BudgetTone = "ok" | "near" | "over";

export function budgetTone(spent: number, limit: number | null): BudgetTone {
  if (limit == null) return "ok";
  if (spent > limit) return "over";
  if (limit > 0 && spent / limit >= 0.85) return "near";
  return "ok";
}
