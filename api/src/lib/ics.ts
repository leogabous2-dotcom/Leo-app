/** Minimal RFC 5545 helpers. */

/** Escape TEXT values: backslash, semicolon, comma, newline. */
export function icsEscape(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
}

const enc = new TextEncoder();

/** Fold a content line so no line exceeds 75 octets, continuation lines start with a space. */
export function icsFold(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > limit) {
      out.push(cur);
      cur = " " + ch;
      bytes = 1 + n;
      limit = 75;
    } else {
      cur += ch;
      bytes += n;
    }
  }
  out.push(cur);
  return out.join("\r\n");
}

/** UTC timestamp as YYYYMMDDTHHMMSSZ. */
export function icsUtc(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}
export const icsDate = (d: string) => d.replace(/-/g, "");

export function buildCalendar(lines: string[]): string {
  return lines.map(icsFold).join("\r\n") + "\r\n";
}
