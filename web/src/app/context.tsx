import { createContext, useContext, type ReactNode } from "react";
import type { Employee, Shift, ShiftTemplate, Task, Transaction, User } from "../api/types";
import type { Route } from "./router";

export type SheetState =
  | { kind: "quick"; tab: "task" | "shift" | "expense" | "note"; assigneeId?: string; date?: string }
  | { kind: "task"; task: Task }
  | { kind: "shift"; shift?: Shift; employeeId?: string; date?: string }
  | { kind: "expense"; transaction?: Transaction }
  | { kind: "employee"; employee?: Employee }
  | { kind: "account" }
  | { kind: "budget"; categoryId: string; categoryName: string; month: string; limitMinor: number | null }
  | { kind: "template"; template?: ShiftTemplate }
  | { kind: "confirm"; title: string; body: string; confirm: string; onConfirm: () => Promise<void> | void }
  | { kind: "menu"; title: string; actions: { id: string; label: string; danger?: boolean; run: () => void }[] };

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
