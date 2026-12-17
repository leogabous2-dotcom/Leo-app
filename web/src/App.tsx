import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, errorText, isLocalMode, setUnauthorizedHandler } from "./api/client";
import type { User } from "./api/types";
import { AppProvider, useApp, type SheetState } from "./app/context";
import { href, isTabRoute, parentOf, parseRoute, tabOf, type Route } from "./app/router";
import { Icon } from "./components/Icons";
import { OfflineBanner, Segmented, Sheet } from "./components/Ui";
import { AccountForm, BudgetForm, EmployeeForm, ExpenseForm, NoteQuickForm, ShiftForm, TaskForm, TemplateForm } from "./screens/forms";
import { MoneyScreen, BudgetsScreen, CategoriesScreen, TransactionsScreen } from "./screens/MoneyScreens";
import { NoteEditor, NotesScreen } from "./screens/NotesScreens";
import { EmployeeScreen, PresetsScreen, TeamScreen } from "./screens/TeamScreens";
import { TodayScreen } from "./screens/TodayScreen";
import { mondayOf, stockholmMonth, stockholmToday } from "./lib/time";
import { t, type StringKey } from "./strings";

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [bootError, setBootError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setBootError(null);
    setUser(undefined);
    api.me().then((r) => setUser(r.user)).catch((err: unknown) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) setUser(null);
      else {
        setUser(undefined);
        setBootError(errorText(err, t("state.loadError")));
      }
    });
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    refresh();
  }, [refresh]);

  if (bootError && user === undefined) {
    return (
      <main className="login">
        <h1 className="title">Leo</h1>
        <p role="alert">{bootError}</p>
        <button type="button" className="btn primary" onClick={refresh}>{t("common.retry")}</button>
      </main>
    );
  }
  if (user === undefined) return <main className="login"><h1 className="title">Leo</h1></main>;
  if (!user) return <Login onSuccess={setUser} />;
  return <Shell user={user} onLogout={() => setUser(null)} />;
}

function Login({ onSuccess }: { onSuccess: (user: User) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.login(email.trim(), password);
      onSuccess(res.user);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <h1 className="title">Leo</h1>
      <p className="muted" style={{ margin: 0 }}>{t("login.lead")}</p>
      <form onSubmit={submit}>
        <label className="block">
          {t("login.email")}
          <input className="field" type="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="block">
          {t("login.password")}
          <input className="field" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
        <button className="btn primary" type="submit" disabled={busy}>{t("login.submit")}</button>
      </form>
    </main>
  );
}

function Shell({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.pathname, location.search));
  const [epoch, setEpoch] = useState(0);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [toasts, setToasts] = useState<{ id: number; message: string; onUndo?: () => void | Promise<void> }[]>([]);
  const [online, setOnline] = useState(navigator.onLine);
  const depth = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const toastId = useRef(0);

  const closeSheet = useCallback(() => setSheet(null), []);
  const openSheet = useCallback((next: SheetState) => setSheet(next), []);
  const bump = useCallback(() => setEpoch((n) => n + 1), []);
  const toast = useCallback((message: string, onUndo?: () => void | Promise<void>) => {
    const id = ++toastId.current;
    setToasts((list) => [...list, { id, message, ...(onUndo ? { onUndo } : {}) }]);
    window.setTimeout(() => setToasts((list) => list.filter((item) => item.id !== id)), 5000);
  }, []);

  const navigate = useCallback((next: Route, mode: "push" | "replace" = "push") => {
    const url = href(next);
    if (mode === "push") {
      depth.current += 1;
      history.pushState({ leo: depth.current }, "", url);
    } else history.replaceState({ leo: depth.current }, "", url);
    setRoute(parseRoute(location.pathname, location.search));
    scrollRef.current?.scrollTo(0, 0);
  }, []);

  const back = useCallback(() => {
    if (depth.current > 0) history.back();
    else {
      const parent = parentOf(route);
      history.replaceState({ leo: 0 }, "", href(parent));
      setRoute(parent);
      scrollRef.current?.scrollTo(0, 0);
    }
  }, [route]);

  useEffect(() => {
    if (typeof history.state?.leo !== "number") history.replaceState({ leo: 0 }, "");
    const onPop = () => {
      depth.current = typeof history.state?.leo === "number" ? history.state.leo : 0;
      setRoute(parseRoute(location.pathname, location.search));
      scrollRef.current?.scrollTo(0, 0);
    };
    window.addEventListener("popstate", onPop);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  useEffect(() => {
    const titles: Record<Route["name"], StringKey> = {
      today: "tab.today", team: "tab.team", week: "team.segment.week", employee: "tab.team",
      presets: "presets.title", notes: "tab.notes", note: "notes.new", money: "tab.money",
      budgets: "money.budgets", categories: "categories.title", transactions: "transactions.title",
    };
    document.title = `${t(titles[route.name])} · Leo`;
  }, [route]);

  const value = { user, route, navigate, back, epoch, bump, toast, openSheet, closeSheet };
  const tabs = isTabRoute(route);
  const showFab = route.name === "today" || route.name === "week" || route.name === "notes" || route.name === "money" || route.name === "transactions";

  function onTab(name: "today" | "team" | "notes" | "money") {
    const onThis = tabOf(route) === name && isTabRoute(route);
    if (onThis) {
      scrollRef.current?.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      return;
    }
    if (name === "today") navigate({ name: "today", date: stockholmToday() });
    else if (name === "team") navigate({ name: "team" });
    else if (name === "notes") navigate({ name: "notes" });
    else navigate({ name: "money", month: stockholmMonth() });
  }

  function onFab() {
    if (route.name === "today") openSheet({ kind: "quick", tab: "task", date: route.date });
    else if (route.name === "week") openSheet({ kind: "shift", date: route.monday === mondayOf(stockholmToday()) ? stockholmToday() : route.monday });
    else if (route.name === "notes") openSheet({ kind: "quick", tab: "note", ...(route.employeeId ? {} : {}), ...(route.taskId ? {} : {}) });
    else openSheet({ kind: "expense" });
  }

  return (
    <AppProvider value={value}>
      <div className={tabs ? "app has-tabs" : "app"}>
        <div className="scroll" ref={scrollRef}>
          <OfflineBanner online={isLocalMode || online} />
          <Screen />
        </div>
        {showFab ? (
          <button type="button" className="fab" aria-label={route.name === "money" || route.name === "transactions" ? t("money.addExpense") : route.name === "week" ? t("week.addShift") : t("quickAdd.open")} onClick={onFab}>
            <Icon name="plus" size={28} />
          </button>
        ) : null}
        {toasts.length ? (
          <div className="toast-wrap" aria-live="polite">
            {toasts.map((item) => (
              <div key={item.id} className="toast" role="status">
                <span>{item.message}</span>
                {item.onUndo ? (
                  <button type="button" onClick={() => { setToasts((list) => list.filter((x) => x.id !== item.id)); void item.onUndo?.(); }}>{t("common.undo")}</button>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        {tabs ? (
          <nav className="tabbar" aria-label={t("nav.main")}>
            <TabButton id="today" label={t("tab.today")} icon="today" current={tabOf(route) === "today"} onClick={() => onTab("today")} />
            <TabButton id="team" label={t("tab.team")} icon="team" current={tabOf(route) === "team"} onClick={() => onTab("team")} />
            <TabButton id="notes" label={t("tab.notes")} icon="notes" current={tabOf(route) === "notes"} onClick={() => onTab("notes")} />
            <TabButton id="money" label={t("tab.money")} icon="money" current={tabOf(route) === "money"} onClick={() => onTab("money")} />
          </nav>
        ) : null}
        {sheet ? <SheetHost sheet={sheet} onClose={closeSheet} onLogout={onLogout} /> : null}
      </div>
    </AppProvider>
  );
}

function TabButton({ id, label, icon, current, onClick }: { id: string; label: string; icon: "today" | "team" | "notes" | "money"; current: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-current={current ? "page" : undefined} data-testid={`tab-${id}`} onClick={onClick}>
      <Icon name={icon} />
      {label}
    </button>
  );
}

function Screen() {
  const { route } = useApp();
  switch (route.name) {
    case "today": return <TodayScreen />;
    case "team":
    case "week": return <TeamScreen />;
    case "employee": return <EmployeeScreen />;
    case "presets": return <PresetsScreen />;
    case "notes": return <NotesScreen />;
    case "note": return <NoteEditor />;
    case "money": return <MoneyScreen />;
    case "budgets": return <BudgetsScreen />;
    case "categories": return <CategoriesScreen />;
    case "transactions": return <TransactionsScreen />;
  }
}

function SheetHost({ sheet, onClose, onLogout }: { sheet: SheetState; onClose: () => void; onLogout: () => void }) {
  if (sheet.kind === "expense") {
    const title = sheet.transaction
      ? t("common.edit")
      : t("tx.title");
    return (
      <Sheet title={title} onClose={onClose} mode="page">
        <ExpenseForm transaction={sheet.transaction} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "quick") {
    return (
      <Sheet title={t("quickAdd.title")} onClose={onClose}>
        <QuickAdd initial={sheet.tab} date={sheet.date} assigneeId={sheet.assigneeId} onClose={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "task") {
    return <Sheet title={t("common.edit")} onClose={onClose}><TaskForm task={sheet.task} onDone={onClose} /></Sheet>;
  }
  if (sheet.kind === "shift") {
    return (
      <Sheet title={sheet.shift ? t("shift.edit.title") : t("shift.add.title")} onClose={onClose}>
        <ShiftForm shift={sheet.shift} employeeId={sheet.employeeId} date={sheet.date} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "employee") {
    return (
      <Sheet title={sheet.employee ? t("employee.edit") : t("team.addEmployee")} onClose={onClose}>
        <EmployeeForm employee={sheet.employee} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "account") {
    return <Sheet title={t("account.title")} onClose={onClose}><AccountForm onLoggedOut={onLogout} /></Sheet>;
  }
  if (sheet.kind === "budget") {
    return (
      <Sheet title={t("budgets.limit.title", { category: sheet.categoryName })} onClose={onClose}>
        <BudgetForm categoryId={sheet.categoryId} categoryName={sheet.categoryName} month={sheet.month} limitMinor={sheet.limitMinor} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "template") {
    return (
      <Sheet title={sheet.template ? t("common.edit") : t("presets.add")} onClose={onClose}>
        <TemplateForm template={sheet.template} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "confirm") {
    return (
      <Sheet title={sheet.title} onClose={onClose}>
        <p style={{ margin: 0 }}>{sheet.body}</p>
        <button type="button" className="btn primary" onClick={() => { void Promise.resolve(sheet.onConfirm()).then(onClose).catch(() => {}); }}>{sheet.confirm}</button>
        <button type="button" className="btn secondary" onClick={onClose}>{t("common.cancel")}</button>
      </Sheet>
    );
  }
  return (
    <Sheet title={sheet.title} onClose={onClose}>
      <div className="menu-list">
        {sheet.actions.map((action) => (
          <button key={action.id} type="button" className={action.danger ? "btn danger" : "btn secondary"} onClick={() => { onClose(); action.run(); }}>
            {action.label}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

function QuickAdd({ initial, date, assigneeId, onClose }: { initial: "task" | "shift" | "expense" | "note"; date?: string; assigneeId?: string; onClose: () => void }) {
  const [tab, setTab] = useState(initial);
  return (
    <>
      <Segmented
        label={t("quickAdd.title")}
        value={tab}
        onChange={setTab}
        options={[
          { value: "task", label: t("quickAdd.tab.task") },
          { value: "shift", label: t("quickAdd.tab.shift") },
          { value: "expense", label: t("quickAdd.tab.expense") },
          { value: "note", label: t("quickAdd.tab.note") },
        ]}
      />
      {tab === "task" ? <TaskForm assigneeId={assigneeId} onDone={onClose} /> : null}
      {tab === "shift" ? <ShiftForm embedded date={date} onDone={onClose} /> : null}
      {tab === "expense" ? <ExpenseForm onDone={onClose} /> : null}
      {tab === "note" ? <NoteQuickForm onDone={onClose} /> : null}
    </>
  );
}
