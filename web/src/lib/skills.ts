import type { Employee, SkillLevel, SkillLevelValue } from "../api/types";

export const SKILL_LEVELS: SkillLevelValue[] = ["training", "certified"];

const LANGUAGE_ALIASES: Record<string, string> = {
  sv: "Svenska",
  svenska: "Svenska",
  swedish: "Svenska",
  en: "Engelska",
  engelska: "Engelska",
  english: "Engelska",
  ar: "Arabiska",
  arabiska: "Arabiska",
  arabic: "Arabiska",
  so: "Somaliska",
  somaliska: "Somaliska",
  somali: "Somaliska",
  fi: "Finska",
  finska: "Finska",
  finnish: "Finska",
  es: "Spanska",
  spanska: "Spanska",
  spanish: "Spanska",
  de: "Tyska",
  tyska: "Tyska",
  german: "Tyska",
  fr: "Franska",
  franska: "Franska",
  french: "Franska",
  fa: "Persiska",
  persiska: "Persiska",
  farsi: "Persiska",
  dari: "Dari",
  ku: "Kurdiska",
  kurdiska: "Kurdiska",
  tr: "Turkiska",
  turkiska: "Turkiska",
  pl: "Polska",
  polska: "Polska",
  bs: "Bosniska",
  bosniska: "Bosniska",
  hr: "Kroatiska",
  kroatiska: "Kroatiska",
  sr: "Serbiska",
  serbiska: "Serbiska",
  ru: "Ryska",
  ryska: "Ryska",
  zh: "Kinesiska",
  kinesiska: "Kinesiska",
};

export function normalizeLanguageName(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  const alias = LANGUAGE_ALIASES[trimmed.toLocaleLowerCase("sv-SE")];
  if (alias) return alias;
  return trimmed.charAt(0).toLocaleUpperCase("sv-SE") + trimmed.slice(1);
}

export function isSkillLevelValue(value: unknown): value is SkillLevelValue {
  return value === "certified" || value === "training";
}

export function materializedSkillLevels(employee: Pick<Employee, "skillLevels" | "workAreaIds">): SkillLevel[] {
  if ((employee.skillLevels ?? []).length) return [...(employee.skillLevels ?? [])];
  return (employee.workAreaIds ?? []).map((workAreaId) => ({ workAreaId, level: "certified" as const }));
}

export function skillLevelOf(employee: Pick<Employee, "skillLevels" | "workAreaIds">, workAreaId: string): SkillLevelValue | null {
  const hit = materializedSkillLevels(employee).find((row) => row.workAreaId === workAreaId);
  return hit?.level ?? null;
}

export function languageLevelOf(employee: Pick<Employee, "languageLevels">, language: string): SkillLevelValue | null {
  const key = normalizeLanguageName(language).toLocaleLowerCase("sv-SE");
  return (employee.languageLevels ?? []).find((row) => row.language.toLocaleLowerCase("sv-SE") === key)?.level ?? null;
}

export function nextSkillLevel(current: SkillLevelValue | null): SkillLevelValue | null {
  if (current == null) return "training";
  if (current === "training") return "certified";
  return null;
}

export function skillLevelLabel(level: SkillLevelValue | null): string {
  if (level === "certified") return "Certifierad";
  if (level === "training") return "Under upplärning";
  return "Ej utbildad";
}

export function skillGlyph(level: SkillLevelValue | null): string {
  if (level === "certified") return "✓";
  if (level === "training") return "◐";
  return "—";
}

export function withSkillLevel(levels: SkillLevel[] | undefined, workAreaId: string, level: SkillLevelValue | null): SkillLevel[] {
  const next = (levels ?? []).filter((row) => row.workAreaId !== workAreaId);
  if (level) next.push({ workAreaId, level });
  return next.sort((a, b) => a.workAreaId.localeCompare(b.workAreaId));
}

export function withLanguageLevel(
  levels: Array<{ language: string; level: SkillLevelValue }> | undefined,
  language: string,
  level: SkillLevelValue | null,
): Array<{ language: string; level: SkillLevelValue }> {
  const name = normalizeLanguageName(language);
  const next = (levels ?? []).filter((row) => row.language.toLocaleLowerCase("sv-SE") !== name.toLocaleLowerCase("sv-SE"));
  if (level && name) next.push({ language: name, level });
  return next.sort((a, b) => a.language.localeCompare(b.language, "sv"));
}

export function certifiedAreaIds(employee: Pick<Employee, "skillLevels" | "workAreaIds">): string[] {
  const fromSkills = (employee.skillLevels ?? []).filter((row) => row.level === "certified").map((row) => row.workAreaId);
  if (fromSkills.length || (employee.skillLevels ?? []).length) return fromSkills;
  return [...(employee.workAreaIds ?? [])];
}

/** Parse free-text skills into certified language levels without dropping unknown tokens. */
export function migrateLanguagesFromSkills(skills: string, existing?: Array<{ language: string; level: SkillLevelValue }>): {
  languageLevels: Array<{ language: string; level: SkillLevelValue }>;
  leftoverSkills: string;
} {
  if (existing && existing.length) {
    return { languageLevels: existing, leftoverSkills: skills };
  }
  const tokens = skills.split(/[,;/]| och /i).map((part) => part.trim()).filter(Boolean);
  if (!tokens.length) return { languageLevels: [], leftoverSkills: skills };
  const languageLevels: Array<{ language: string; level: SkillLevelValue }> = [];
  const leftover: string[] = [];
  for (const token of tokens) {
    const alias = LANGUAGE_ALIASES[token.toLocaleLowerCase("sv-SE")];
    if (alias) {
      if (!languageLevels.some((row) => row.language === alias)) languageLevels.push({ language: alias, level: "certified" });
    } else leftover.push(token);
  }
  if (!languageLevels.length) return { languageLevels: [], leftoverSkills: skills };
  return { languageLevels, leftoverSkills: leftover.join(", ") };
}

export function migrateSkillLevels(
  workAreaIds: string[],
  existing?: SkillLevel[],
): SkillLevel[] {
  if (existing && existing.length) return existing;
  return workAreaIds.map((workAreaId) => ({ workAreaId, level: "certified" as const }));
}

export function collectLanguages(employees: Array<Pick<Employee, "languageLevels">>): string[] {
  const names = new Set<string>();
  for (const employee of employees) {
    for (const row of employee.languageLevels ?? []) names.add(row.language);
  }
  return [...names].sort((a, b) => a.localeCompare(b, "sv"));
}

export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts[0] ?? name;
  return `${parts[0]} ${parts[parts.length - 1]!.charAt(0)}.`;
}
