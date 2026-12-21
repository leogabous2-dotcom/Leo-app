import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, errorText, exportLocalBackup, importLocalBackup, isLocalMode, setUnauthorizedHandler } from "./api/client";
import type { User } from "./api/types";
import { AppProvider, useApp, type QuickTab, type SheetState } from "./app/context";
import { href, isTabRoute, parentOf, parseRoute, tabOf, type Route } from "./app/router";
import { Icon } from "./components/Icons";
import { OfflineBanner, Segmented, Sheet } from "./components/Ui";
import {
  ContactTrendForm, EscalationContactForm, InboxSheet, ManageTrendsSheet, WeeklyReportSheet,
} from "./screens/Drop3BScreens";
import { BreakForm, BreaksSheet, CoverageSheet, IncidentForm } from "./screens/Drop3Screens";
import { FollowUpsScreen } from "./screens/FollowUpsScreen";
import {
  AbsenceForm, AccountForm, CoachingForm, CoachingSessionForm, EmployeeForm, FollowUpForm, KpiForm, NoteQuickForm, OnboardingEditorForm, OnboardingTemplateForm, ResponseTemplateForm, ShiftForm, TaskForm, TemplateForm, WorkAreaForm,
} from "./screens/forms";
import { NoteEditor, NotesScreen } from "./screens/NotesScreens";
import { SearchOverlay } from "./screens/SearchOverlay";
import { EmployeeScreen, PresetsScreen, TeamScreen } from "./screens/TeamScreens";
import { TodayScreen } from "./screens/TodayScreen";
import { downloadIcs, weekCalendarIcs } from "./lib/ics";
import { addDays, formatDay, mondayOf, stockholmToday } from "./lib/time";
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
  const [searchOpen, setSearchOpen] = useState(false);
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
      today: "tab.today",
      team: "tab.team",
      employee: "tab.team",
      presets: "presets.title",
      followups: "tab.followups",
      notes: "tab.notes",
      note: "notes.new",
    };
    document.title = `${t(titles[route.name])} · Leo`;
  }, [route]);

  const value = { user, route, navigate, back, epoch, bump, toast, openSheet, closeSheet, openSearch: () => setSearchOpen(true) };
  const tabs = isTabRoute(route);

  function onTab(name: "today" | "team" | "followups" | "notes") {
    if (tabOf(route) === name && isTabRoute(route)) {
      scrollRef.current?.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      return;
    }
    if (name === "today") navigate({ name: "today", date: stockholmToday() });
    else if (name === "team") navigate({ name: "team", view: "agents", monday: route.name === "team" ? route.monday : mondayOf(stockholmToday()) });
    else if (name === "followups") navigate({ name: "followups" });
    else navigate({ name: "notes" });
  }

  function onFab() {
    if (route.name === "notes" && route.view === "replies") {
      openSheet({ kind: "reply" });
      return;
    }
    if (route.name === "notes" && route.view === "contacts") {
      openSheet({ kind: "escalationContact" });
      return;
    }
    if (route.name === "followups" && route.view === "trends") {
      openSheet({ kind: "contactTrend" });
      return;
    }
    const tab: QuickTab = route.name === "followups" ? "followup" : route.name === "notes" ? "note" : "task";
    const date = route.name === "today" ? route.date : undefined;
    openSheet({ kind: "quick", tab, ...(date ? { date } : {}) });
  }

  return (
    <AppProvider value={value}>
      <div className={tabs ? "app has-tabs" : "app"}>
        <div className="scroll" ref={scrollRef}>
          <OfflineBanner online={isLocalMode || online} />
          <Screen />
        </div>
        {tabs ? (
          <button type="button" className="fab" aria-label={t("quickAdd.open")} onClick={onFab}>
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
            <TabButton id="followups" label={t("tab.followups")} icon="followups" current={tabOf(route) === "followups"} onClick={() => onTab("followups")} />
            <TabButton id="notes" label={t("tab.notes")} icon="notes" current={tabOf(route) === "notes"} onClick={() => onTab("notes")} />
          </nav>
        ) : null}
        {searchOpen ? <SearchOverlay onClose={() => setSearchOpen(false)} /> : null}
        {sheet ? <SheetHost sheet={sheet} onClose={closeSheet} onLogout={onLogout} /> : null}
      </div>
    </AppProvider>
  );
}

function TabButton({ id, label, icon, current, onClick }: {
  id: string;
  label: string;
  icon: "today" | "team" | "followups" | "notes";
  current: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" aria-current={current ? "page" : undefined} onClick={onClick}>
      <Icon name={icon} />
      {label}
    </button>
  );
}

function Screen() {
  const { route } = useApp();
  switch (route.name) {
    case "today": return <TodayScreen />;
    case "team": return <TeamScreen />;
    case "employee": return <EmployeeScreen />;
    case "presets": return <PresetsScreen />;
    case "followups": return <FollowUpsScreen />;
    case "notes": return <NotesScreen />;
    case "note": return <NoteEditor />;
  }
}

function SheetHost({ sheet, onClose, onLogout }: { sheet: SheetState; onClose: () => void; onLogout: () => void }) {
  const { openSheet } = useApp();
  if (sheet.kind === "quick") {
    return (
      <Sheet title={t("quickAdd.title")} onClose={onClose}>
        <QuickAdd initial={sheet.tab} employeeId={sheet.employeeId} title={sheet.title} body={sheet.body} captureId={sheet.captureId} onClose={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "task") {
    return (
      <Sheet title={sheet.task ? t("common.edit") : t("task.add")} onClose={onClose}>
        <TaskForm task={sheet.task} prefillTitle={sheet.title} captureId={sheet.captureId} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "followup") {
    return (
      <Sheet title={sheet.followUp ? t("follow.edit") : t("follow.add")} onClose={onClose}>
        <FollowUpForm followUp={sheet.followUp} employeeId={sheet.employeeId} prefillTitle={sheet.title} captureId={sheet.captureId} onDone={onClose} />
      </Sheet>
    );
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
      <Sheet title={sheet.employee ? t("agent.edit") : t("team.addAgent")} onClose={onClose}>
        <EmployeeForm employee={sheet.employee} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "area") {
    return (
      <Sheet title={sheet.area ? t("area.edit") : t("area.add")} onClose={onClose}>
        <WorkAreaForm area={sheet.area} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "absence") {
    return (
      <Sheet title={sheet.absence ? t("absence.edit") : t("absence.add")} onClose={onClose}>
        <AbsenceForm absence={sheet.absence} employeeId={sheet.employeeId} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "coaching") {
    return <Sheet title={t("coach.add")} onClose={onClose}><CoachingForm employeeId={sheet.employeeId} onDone={onClose} /></Sheet>;
  }
  if (sheet.kind === "qa") {
    return (
      <Sheet title={sheet.session ? t("qa.edit") : t("qa.new")} onClose={onClose}>
        <CoachingSessionForm session={sheet.session} employeeId={sheet.employeeId} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "kpi") {
    return (
      <Sheet title={sheet.entry ? t("kpi.edit") : t("kpi.new")} onClose={onClose}>
        <KpiForm entry={sheet.entry} employeeId={sheet.employeeId} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "onboarding") {
    return (
      <Sheet title={t("onboard.title")} onClose={onClose}>
        <OnboardingEditorForm employeeId={sheet.employeeId} items={sheet.items} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "onboardingTemplate") {
    return <Sheet title={t("onboard.template")} onClose={onClose}><OnboardingTemplateForm onDone={onClose} /></Sheet>;
  }
  if (sheet.kind === "template") {
    return (
      <Sheet title={sheet.template ? t("common.edit") : t("presets.add")} onClose={onClose}>
        <TemplateForm template={sheet.template} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "reply") {
    return (
      <Sheet title={sheet.template ? t("replies.edit") : t("replies.new")} onClose={onClose}>
        <ResponseTemplateForm template={sheet.template} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "incident") {
    return (
      <Sheet title={sheet.incident ? t("incident.edit") : t("incident.logTitle")} onClose={onClose}>
        <IncidentForm incident={sheet.incident} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "breaks") {
    return <Sheet title={t("breaks.title", { day: formatDay(sheet.date) })} onClose={onClose}><BreaksSheet date={sheet.date} onClose={onClose} /></Sheet>;
  }
  if (sheet.kind === "break") {
    return <Sheet title={sheet.slot ? t("common.edit") : t("breaks.add").replace(/^\+\s*/, "")} onClose={onClose}><BreakForm date={sheet.date} slot={sheet.slot} employeeId={sheet.employeeId} onDone={() => openSheet({ kind: "breaks", date: sheet.date })} /></Sheet>;
  }
  if (sheet.kind === "coverage") {
    return <Sheet title={t("skills.coverage")} onClose={onClose}><CoverageSheet areaId={sheet.areaId} date={sheet.date} /></Sheet>;
  }
  if (sheet.kind === "inbox") return <Sheet title={t("capture.inboxTitle")} onClose={onClose}><InboxSheet onClose={onClose} /></Sheet>;
  if (sheet.kind === "weeklyReport") return <Sheet title={t("pulse.report")} onClose={onClose}><WeeklyReportSheet monday={sheet.monday} /></Sheet>;
  if (sheet.kind === "contactTrend") {
    return (
      <Sheet title={sheet.trend ? t("trends.editTitle") : t("trends.newTitle")} onClose={onClose}>
        <ContactTrendForm trend={sheet.trend} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "manageTrends") return <Sheet title={t("trends.manageTitle")} onClose={onClose}><ManageTrendsSheet /></Sheet>;
  if (sheet.kind === "escalationContact") {
    return (
      <Sheet title={sheet.contact ? t("contacts.edit") : t("contacts.new")} onClose={onClose}>
        <EscalationContactForm contact={sheet.contact} onDone={onClose} />
      </Sheet>
    );
  }
  if (sheet.kind === "account") return <Sheet title={t("account.title")} onClose={onClose}><AccountForm onLoggedOut={onLogout} /></Sheet>;
  if (sheet.kind === "backup") return <Sheet title={t("backup.title")} onClose={onClose}><BackupPanel onClose={onClose} /></Sheet>;
  if (sheet.kind === "confirm") {
    return (
      <Sheet title={sheet.title} onClose={onClose}>
        <p style={{ margin: 0 }}>{sheet.body}</p>
        <button type="button" className="btn primary" onClick={() => { void Promise.resolve(sheet.onConfirm()).then(onClose); }}>{sheet.confirm}</button>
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

function QuickAdd({ initial, employeeId, title, body, captureId, onClose }: { initial: QuickTab; employeeId?: string; title?: string; body?: string; captureId?: string; onClose: () => void }) {
  const [tab, setTab] = useState(initial);
  return (
    <>
      <Segmented
        label={t("quickAdd.title")}
        value={tab}
        onChange={setTab}
        options={[
          { value: "task", label: t("quickAdd.tab.task") },
          { value: "followup", label: t("quickAdd.tab.followup") },
          { value: "note", label: t("quickAdd.tab.note") },
        ]}
      />
      {tab === "task" ? <TaskForm assigneeId={employeeId} prefillTitle={title} captureId={captureId} onDone={onClose} /> : null}
      {tab === "followup" ? <FollowUpForm employeeId={employeeId} prefillTitle={title ?? body} captureId={captureId} onDone={onClose} /> : null}
      {tab === "note" ? <NoteQuickForm employeeId={employeeId} prefillBody={body ?? title} captureId={captureId} onDone={onClose} /> : null}
    </>
  );
}

function BackupPanel({ onClose }: { onClose: () => void }) {
  const { bump, toast, openSheet } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onExportCalendar() {
    try {
      const today = stockholmToday();
      const monday = mondayOf(today);
      const [followUps, shifts, employees, areas] = await Promise.all([
        api.followUps(),
        api.shifts({ from: monday, to: addDays(monday, 7) }),
        api.employees(),
        api.workAreas(),
      ]);
      downloadIcs(`leo-kalender-${today}.ics`, weekCalendarIcs(followUps, shifts, employees, areas, today));
      toast(t("calendar.added"));
    } catch (err) {
      setError(errorText(err, t("backup.exportFailed")));
    }
  }

  async function onExport() {
    try {
      const json = await exportLocalBackup();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `leo-${stockholmToday()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(errorText(err, t("backup.exportFailed")));
    }
  }

  async function onFile(file: File) {
    setError(null);
    setPending(await file.text());
  }

  async function confirmImport() {
    if (pending == null) return;
    try {
      await importLocalBackup(pending);
      bump();
      toast(t("backup.imported"));
      onClose();
    } catch (err) {
      setError(errorText(err, t("backup.invalid")));
    }
  }

  if (!isLocalMode) {
    return <p className="muted">{t("backup.localNote")}</p>;
  }

  if (pending != null) {
    return (
      <div className="stack">
        <p className="backup-confirm">{t("backup.confirm")}</p>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
        <button type="button" className="btn primary" onClick={() => void confirmImport()}>{t("backup.replace")}</button>
        <button type="button" className="btn secondary" onClick={() => { setPending(null); setError(null); }}>{t("common.cancel")}</button>
      </div>
    );
  }

  return (
    <div className="stack">
      <p className="muted" style={{ margin: 0 }}>{t("backup.localNote")}</p>
      <button type="button" className="btn primary" onClick={() => void onExport()}>{t("backup.export")}</button>
      <button type="button" className="btn secondary" onClick={() => void onExportCalendar()}>{t("calendar.export")}</button>
      <button type="button" className="btn secondary" onClick={() => fileRef.current?.click()}>{t("backup.import")}</button>
      <button type="button" className="btn secondary" onClick={() => openSheet({ kind: "onboardingTemplate" })}>{t("onboard.template")}</button>
      <input
        ref={fileRef}
        className="sr-only"
        type="file"
        accept="application/json,.json"
        aria-label={t("backup.import")}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void onFile(file);
        }}
      />
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </div>
  );
}
