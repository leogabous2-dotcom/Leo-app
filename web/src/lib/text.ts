export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1] ?? "") : "";
  const chars = (first.charAt(0) + (last ? last.charAt(0) : first.charAt(1))).toLocaleUpperCase("sv-SE");
  return chars || "?";
}

export function cx(...xs: Array<string | false | null | undefined>): string {
  return xs.filter(Boolean).join(" ");
}
