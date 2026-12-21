import type { CoachingRubric, CoachingSession, CoachingSessionKind, RubricScore } from "../api/types";

export const COACHING_SESSION_KINDS: CoachingSessionKind[] = ["coaching", "qa", "praise", "development"];
export const RUBRIC_KEYS = ["greeting", "resolution", "documentation"] as const;
export type RubricKey = (typeof RUBRIC_KEYS)[number];

export function coachingSessionKindLabel(kind: CoachingSessionKind): string {
  if (kind === "qa") return "Samtalslyssning (QA)";
  if (kind === "praise") return "Beröm";
  if (kind === "development") return "Utveckling";
  return "Coaching";
}

export function rubricScoreLabel(score: RubricScore): string {
  return score === "good" ? "Bra" : "Behöver övas";
}

export function rubricFieldLabel(key: RubricKey): string {
  if (key === "greeting") return "Bemötande";
  if (key === "resolution") return "Lösningsgrad";
  return "Dokumentation";
}

export function rubricSummary(rubric: CoachingRubric | null | undefined): string {
  if (!rubric) return "";
  return RUBRIC_KEYS
    .filter((key) => rubric[key])
    .map((key) => `${rubricFieldLabel(key)}: ${rubricScoreLabel(rubric[key]!)}`)
    .join(" · ");
}

export function needsCoachingFollowUp(session: CoachingSession): boolean {
  return Boolean(session.actionItems?.trim()) && !session.followUpReminderId;
}

export function coachingFollowUpTitle(session: Pick<CoachingSession, "actionItems" | "kind">): string {
  const first = session.actionItems?.trim().split("\n")[0]?.trim() ?? "";
  if (first) return first.slice(0, 80);
  return `Uppföljning: ${coachingSessionKindLabel(session.kind)}`;
}

export function normalizeRubric(raw: CoachingRubric | null | undefined): CoachingRubric | null {
  if (!raw) return null;
  const next: CoachingRubric = {};
  for (const key of RUBRIC_KEYS) {
    const value = raw[key];
    if (value === "good" || value === "needs_work") next[key] = value;
  }
  return Object.keys(next).length ? next : null;
}
