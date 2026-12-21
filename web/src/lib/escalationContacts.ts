import type { EscalationContact } from "../api/types";

export const DEFAULT_CONTACT_AREAS = ["Teknik", "Faktura", "Logistik", "Akut"] as const;

/** True when `contact` looks like a dialable phone number rather than email/Teams/channel. */
export function looksLikePhone(contact: string): boolean {
  const raw = contact.trim();
  if (!raw) return false;
  if (raw.includes("@") || /teams|slack|kanal|channel/i.test(raw)) return false;
  if (!/^[+\d\s()./-]+$/.test(raw)) return false;
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

export function telHref(contact: string): string {
  const trimmed = contact.trim();
  const plus = trimmed.startsWith("+") ? "+" : "";
  return `tel:${plus}${trimmed.replace(/\D/g, "")}`;
}

export function contactCopyText(row: Pick<EscalationContact, "contact" | "notes">): string {
  const notes = row.notes?.trim();
  return notes ? `${row.contact.trim()}\n${notes}` : row.contact.trim();
}

export function contactAreas(rows: EscalationContact[]): string[] {
  const extras = [...new Set(rows.map((row) => row.area.trim()).filter(Boolean))]
    .filter((area) => !DEFAULT_CONTACT_AREAS.includes(area as typeof DEFAULT_CONTACT_AREAS[number]))
    .sort((a, b) => a.localeCompare(b, "sv"));
  return [...DEFAULT_CONTACT_AREAS, ...extras];
}

export function sortContacts(rows: EscalationContact[]): EscalationContact[] {
  return rows.slice().sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "sv") || a.id.localeCompare(b.id));
}
