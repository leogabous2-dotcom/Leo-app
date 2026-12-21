import { createContext, useContext, type ReactNode } from "react";
import type { Absence, BreakSlot, CoachingSession, ContactTrend, Employee, EscalationContact, FollowUp, Incident, KpiEntry, OnboardingItem, ResponseTemplate, Shift, ShiftTemplate, Task, User, WorkArea } from "../api/types";
import type { Route } from "./router";

export type QuickTab = "task" | "followup" | "note";

export type SheetState =
  | { kind: "quick"; tab: QuickTab; employeeId?: string; date?: string; title?: string; body?: string; captureId?: string }
  | { kind: "task"; task?: Task; title?: string; captureId?: string }
  | { kind: "followup"; followUp?: FollowUp; employeeId?: string; title?: string; captureId?: string }
  | { kind: "shift"; shift?: Shift; employeeId?: string; date?: string }
  | { kind: "employee"; employee?: Employee }
  | { kind: "area"; area?: WorkArea }
  | { kind: "absence"; absence?: Absence; employeeId?: string }
  | { kind: "coaching"; employeeId: string }
  | { kind: "qa"; employeeId: string; session?: CoachingSession }
  | { kind: "kpi"; employeeId?: string | null; entry?: KpiEntry }
  | { kind: "onboarding"; employeeId: string; items: OnboardingItem[] }
  | { kind: "onboardingTemplate" }
  | { kind: "template"; template?: ShiftTemplate }
  | { kind: "reply"; template?: ResponseTemplate }
  | { kind: "account" }
  | { kind: "backup" }
  | { kind: "confirm"; title: string; body: string; confirm: string; onConfirm: () => Promise<void> | void }
  | { kind: "menu"; title: string; actions: { id: string; label: string; danger?: boolean; run: () => void }[] }
  | { kind: "incident"; incident?: Incident }
  | { kind: "breaks"; date: string }
  | { kind: "break"; date: string; slot?: BreakSlot; employeeId?: string }
  | { kind: "coverage"; areaId?: string; date: string }
  | { kind: "inbox" }
  | { kind: "weeklyReport"; monday?: string }
  | { kind: "contactTrend"; trend?: ContactTrend }
  | { kind: "manageTrends" }
  | { kind: "escalationContact"; contact?: EscalationContact };

export type AppContextValue = {
  user: User;
  route: Route;
  navigate: (route: Route, mode?: "push" | "replace") => void;
  back: () => void;
  epoch: number;
  bump: () => void;
  toast: (message: string, onUndo?: () => void | Promise<void>) => void;
  openSheet: (sheet: SheetState) => void;
  closeSheet: () => void;
  openSearch: () => void;
};

const Ctx = createContext<AppContextValue | null>(null);

export function AppProvider({ value, children }: { value: AppContextValue; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside provider");
  return v;
}
