import type { OnboardingItem, OnboardingTemplateItem } from "../api/types";

export const DEFAULT_ONBOARDING_TEMPLATE: OnboardingTemplateItem[] = [
  { label: "Välkomstsamtal och rundtur", dueDayOffset: 0, sortOrder: 0 },
  { label: "Inloggningar och systemåtkomst", dueDayOffset: 0, sortOrder: 1 },
  { label: "Genomgång av sekretess och GDPR", dueDayOffset: 1, sortOrder: 2 },
  { label: "Bredvidgång: lyssna på samtal", dueDayOffset: 2, sortOrder: 3 },
  { label: "Utbildning i ärendehanteringssystemet", dueDayOffset: 3, sortOrder: 4 },
  { label: "Hantera egna ärenden med stöd", dueDayOffset: 7, sortOrder: 5 },
  { label: "Genomgång av kvalitetsmål (KPI)", dueDayOffset: 14, sortOrder: 6 },
  { label: "Första uppföljningssamtal / 1:1", dueDayOffset: 30, sortOrder: 7 },
  { label: "Utvärdering efter introduktionsperioden", dueDayOffset: 90, sortOrder: 8 },
];

export function cloneOnboardingTemplate(template: OnboardingTemplateItem[] = DEFAULT_ONBOARDING_TEMPLATE): OnboardingTemplateItem[] {
  return template.map((item, index) => ({
    label: item.label,
    category: item.category ?? null,
    dueDayOffset: item.dueDayOffset ?? null,
    sortOrder: typeof item.sortOrder === "number" ? item.sortOrder : index,
  }));
}

export function onboardingProgress(items: OnboardingItem[]): { done: number; total: number; percent: number } {
  const total = items.length;
  const done = items.filter((item) => item.done).length;
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  return { done, total, percent };
}

export function seedOnboardingItems(
  employeeId: string,
  template: OnboardingTemplateItem[],
  nextId: () => string,
): OnboardingItem[] {
  return cloneOnboardingTemplate(template)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, "sv"))
    .map((item, index) => ({
      id: nextId(),
      employeeId,
      label: item.label,
      category: item.category ?? null,
      dueDayOffset: item.dueDayOffset ?? null,
      done: false,
      doneAt: null,
      sortOrder: item.sortOrder ?? index,
    }));
}

export function sortOnboardingItems(items: OnboardingItem[]): OnboardingItem[] {
  return items.slice().sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, "sv") || a.id.localeCompare(b.id));
}
