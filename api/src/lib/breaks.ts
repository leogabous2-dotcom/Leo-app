/** Break-dip calculation (Raster): periods where breaks drop a work area below minStaff. */

export interface DipShift { employeeId: string; workAreaId: string | null; startsAt: Date; endsAt: Date }
export interface DipBreak { employeeId: string; workAreaId: string | null; startsAt: string; endsAt: string } // HH:MM local
export interface DipArea { id: string; name: string; minStaff: number }
export interface BreakDip { workAreaId: string; workAreaName: string; startsAt: string; endsAt: string; availableCount: number; minStaff: number }

const toMin = (hm: string) => +hm.slice(0, 2) * 60 + +hm.slice(3, 5);
const toHm = (m: number) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");

/**
 * For each area, split the day at every break boundary. In each slice, count distinct employees on that area
 * whose shift covers the slice, minus those on a break covering the slice (absent employees excluded).
 * Adjacent slices with the same count are merged. A dip is a merged slice with availableCount < minStaff
 * that is caused by at least one break (areas already understaffed without breaks are not reported).
 * localMinute converts an instant to minutes since local midnight of the date (clamped to 0..1440).
 */
export function computeBreakDips(
  areas: DipArea[], shifts: DipShift[], brks: DipBreak[], absentIds: Set<string>,
  localMinute: (d: Date, end: boolean) => number,
): BreakDip[] {
  const out: BreakDip[] = [];
  for (const area of areas) {
    const areaShifts = shifts.filter((s) => s.workAreaId === area.id && !absentIds.has(s.employeeId))
      .map((s) => ({ employeeId: s.employeeId, start: localMinute(s.startsAt, false), end: localMinute(s.endsAt, true) }));
    if (!areaShifts.length) continue;
    const areaBreaks = brks.filter((b) => b.workAreaId === area.id)
      .map((b) => ({ employeeId: b.employeeId, start: toMin(b.startsAt), end: toMin(b.endsAt) }));
    if (!areaBreaks.length) continue;
    const points = new Set<number>();
    for (const b of areaBreaks) { points.add(b.start); points.add(b.end); }
    for (const s of areaShifts) { points.add(s.start); points.add(s.end); }
    const sorted = [...points].filter((p) => p >= 0 && p <= 1440).sort((a, b) => a - b);
    type Slice = { start: number; end: number; avail: number; base: number; broken: boolean };
    const slices: Slice[] = [];
    for (let i = 0; i + 1 < sorted.length; i++) {
      const a = sorted[i]!, b = sorted[i + 1]!;
      if (b <= a) continue;
      const onShift = new Set(areaShifts.filter((s) => s.start <= a && s.end >= b).map((s) => s.employeeId));
      const onBreak = new Set(areaBreaks.filter((x) => x.start <= a && x.end >= b).map((x) => x.employeeId));
      const broken = [...onBreak].some((e) => onShift.has(e));
      const avail = [...onShift].filter((e) => !onBreak.has(e)).length;
      const prev = slices[slices.length - 1];
      if (prev && prev.end === a && prev.avail === avail && prev.broken === broken && prev.base === onShift.size) {
        prev.end = b;
      } else slices.push({ start: a, end: b, avail, base: onShift.size, broken });
    }
    for (const s of slices) {
      if (s.broken && s.avail < area.minStaff) {
        out.push({ workAreaId: area.id, workAreaName: area.name, startsAt: toHm(s.start), endsAt: toHm(s.end), availableCount: s.avail, minStaff: area.minStaff });
      }
    }
  }
  return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.workAreaName.localeCompare(b.workAreaName, "sv"));
}
