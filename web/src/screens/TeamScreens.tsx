import { useMemo, useState } from "react";
import { api, errorText } from "../api/client";
import type { Employee, Shift, Task } from "../api/types";
import { useApp } from "../app/context";
import { useLoad } from "../app/useLoad";
import { Icon } from "../components/Icons";
import { EmptyState, LoadGate, SearchField, Segmented, SwipeRow } from "../components/Ui";
import { initials } from "../lib/text";
import { deleteTask, TaskRow, toggleTask } from "./TodayScreen";
import {
  addDays, compactClock, formatDay, formatHm, formatWeekRange, hm, isoWeek, localDate, mondayOf, spansNextDay, stockholmDateTime, stockholmToday, templateOvernight, weekdayShort,
} from "../lib/time";
import { svCount, t } from "../strings";

function nextDay(date: string): string {
  return addDays(date, 1);
}

export function TeamScreen() {
  const { route, navigate, epoch, openSheet } = useApp();
  const today = stockholmToday();
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const load = useLoad(async () => {
    const [active, archived, shifts, tasks] = await Promise.all([
      api.employees({ active: "true" }),
      api.employees({ active: "false" }),
      api.shifts({ from: today, to: addDays(today, 21) }),
      api.tasks(),
    ]);
    return { active, archived, shifts, tasks };
  }, [epoch, today]);

  const segment = route.name === "week" ? "week" : "people";
  return (
    <div className="pad">
      <header className="header" style={{ margin: "0 -16px" }}>
        <div>
          <h1 className="title">{t("team.title")}</h1>
          <TeamCount load={load} />
        </div>
        <button type="button" className="icon-btn accent" aria-label={t("team.addEmployee")} onClick={() => openSheet({ kind: "employee" })}>
          <Icon name="plus" />
        </button>
      </header>
      <Segmented
        label={t("team.title")}
        value={segment}
        onChange={(value) => {
          if (value === "week") navigate({ name: "week", monday: mondayOf(today) }, route.name === "week" ? "replace" : "push");
          else navigate({ name: "team" }, "replace");
        }}
        options={[{ value: "people", label: t("team.segment.people") }, { value: "week", label: t("team.segment.week") }]}
      />
      {segment === "week" && route.name === "week" ? <WeekBody monday={route.monday} /> : (
        <LoadGate load={load}>
          {({ active, archived, shifts, tasks }) => {
            const q = query.trim().toLocaleLowerCase("sv");
            const match = (e: Employee) => !q || `${e.name} ${e.roleTitle ?? ""}`.toLocaleLowerCase("sv").includes(q);
            const shown = active.filter(match);
            const working = shown.filter((e) => shifts.some((s) => s.employeeId === e.id && coversDay(s, today)));
            const off = shown.filter((e) => !working.includes(e));
            const openOf = (id: string) => tasks.filter((task) => task.assigneeId === id && task.status !== "done").length;
            return (
              <div className="stack" style={{ marginTop: 12 }}>
                <button type="button" className="link-row" onClick={() => navigate({ name: "presets" })}>
                  <strong>{t("team.managePresets")}</strong>
                  <span className="muted">{t("team.managePresetsHint")}</span>
                </button>
                <SearchField label={t("team.search")} value={query} onChange={setQuery} />
                {!active.length && !q ? (
                  <EmptyState icon={<Icon name="team" />} title={t("team.empty.title")} action={<button type="button" className="btn primary" onClick={() => openSheet({ kind: "employee" })}>{t("team.empty.action")}</button>} />
                ) : null}
                {q && !shown.length ? <p className="muted">{t("state.noResults", { query })}</p> : null}
                <Group title={t("team.workingToday", { n: working.length })} people={working} shifts={shifts} today={today} openOf={openOf} />
                <Group title={t("team.offToday", { n: off.length })} people={off} shifts={shifts} today={today} openOf={openOf} />
                <button type="button" className="btn ghost" onClick={() => setShowArchived((v) => !v)}>{showArchived ? t("team.hideArchived") : t("team.showArchived")}</button>
                {showArchived ? (
                  <div className="stack">
                    <h2 className="section-label">{t("team.archived")}</h2>
                    {archived.filter(match).map((e) => <ArchivedRow key={e.id} employee={e} />)}
                  </div>
                ) : null}
              </div>
            );
          }}
        </LoadGate>
      )}
    </div>
  );
}

function TeamCount({ load }: { load: ReturnType<typeof useLoad<{ active: Employee[] }>> }) {
  const n = load.data?.active.length ?? 0;
  return <p className="muted" style={{ margin: "2px 0 8px" }}>{svCount(n, "anställd", "anställda")}</p>;
}

function coversDay(shift: Shift, date: string): boolean {
  const start = new Date(shift.startsAt).getTime();
  const end = new Date(shift.endsAt).getTime();
  return start < stockholmDateTime(nextDay(date), "00:00").getTime() && end > stockholmDateTime(date, "00:00").getTime();
}

function Group({ title, people, shifts, today, openOf }: {
  title: string;
  people: Employee[];
  shifts: Shift[];
  today: string;
  openOf: (id: string) => number;
}) {
  const { navigate } = useApp();
  if (!people.length) return null;
  return (
    <section>
      <h2 className="section-label">{title}</h2>
      <div className="list">
        {people.map((e) => {
          const mine = shifts.filter((s) => s.employeeId === e.id).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
          const todayShift = mine.find((s) => coversDay(s, today));
          const next = mine.find((s) => new Date(s.startsAt).getTime() >= Date.now());
          const meta = todayShift
            ? t("team.todayShift", { start: compactClock(formatHm(todayShift.startsAt)), end: compactClock(formatHm(todayShift.endsAt)) })
            : next
              ? t("team.nextShift", { date: formatDay(next.startsAt), time: formatHm(next.startsAt) })
              : "";
          return (
            <button key={e.id} type="button" className="person" onClick={() => navigate({ name: "employee", id: e.id })}>
              <span className="avatar">{initials(e.name)}</span>
              <span>
                <strong>{e.name}</strong>
                <span className="muted" style={{ display: "block" }}>{e.roleTitle ?? meta}</span>
                {e.roleTitle && meta ? <span className="muted">{meta}</span> : null}
              </span>
              <span className="row">
                <span className="badge">{svCount(openOf(e.id), "öppen", "öppna")}</span>
                <Icon name="chevron" />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function ArchivedRow({ employee }: { employee: Employee }) {
  const { bump, toast } = useApp();
  return (
    <div className="spread card">
      <span>{employee.name}</span>
      <button
        type="button"
        className="btn secondary inline"
        onClick={async () => {
          try { await api.restoreEmployee(employee.id); bump(); }
          catch (err) { toast(errorText(err)); }
        }}
      >{t("employee.restore")}</button>
    </div>
  );
}

export function WeekBody({ monday }: { monday: string }) {
  const { navigate, epoch, openSheet } = useApp();
  const today = stockholmToday();
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(monday, i)), [monday]);
  const load = useLoad(async () => {
    const [employees, shifts] = await Promise.all([
      api.employees({ active: "true" }),
      api.shifts({ from: monday, to: addDays(monday, 6) }),
    ]);
    return { employees, shifts };
  }, [monday, epoch]);
  const names = new Map((load.data?.employees ?? []).map((e) => [e.id, e.name]));
  return (
    <div style={{ marginTop: 12 }}>
      <div className="spread">
        <button type="button" className="icon-btn" aria-label={t("week.previous")} onClick={() => navigate({ name: "week", monday: addDays(monday, -7) }, "replace")}>‹</button>
        <div style={{ textAlign: "center" }}>
          <strong>{t("week.title", { n: isoWeek(monday), range: formatWeekRange(monday) })}</strong>
          {monday !== mondayOf(today) ? (
            <button type="button" className="btn ghost inline" onClick={() => navigate({ name: "week", monday: mondayOf(today) }, "replace")}>{t("week.thisWeek")}</button>
          ) : null}
        </div>
        <button type="button" className="icon-btn" aria-label={t("week.next")} onClick={() => navigate({ name: "week", monday: addDays(monday, 7) }, "replace")}>›</button>
      </div>
      <LoadGate load={load}>
        {({ shifts }) => (
          <div>
            {days.map((day) => {
              const rows = shifts.filter((s) => localDate(new Date(s.startsAt)) === day);
              return (
                <div key={day} className="day-row">
                  <div className="day-col">
                    <span className="day-name">{weekdayShort(day)}</span>
                    <button type="button" className={day === today ? "day-num today" : "day-num"} onClick={() => openSheet({ kind: "shift", date: day })}>
                      {Number(day.slice(8))}
                    </button>
                  </div>
                  <div className="wrap">
                    {rows.length ? rows.map((shift) => {
                      const night = spansNextDay(shift.startsAt, shift.endsAt);
                      return (
                        <button key={shift.id} type="button" className={day === today ? "shift-chip today" : "shift-chip"} onClick={() => openSheet({ kind: "shift", shift })}>
                          {names.get(shift.employeeId) ?? ""} {compactClock(formatHm(shift.startsAt))}–{compactClock(formatHm(shift.endsAt))}{night ? ` ${t("shift.overnight")}` : ""}
                        </button>
                      );
                    }) : <span className="muted">{t("week.emptyDay")}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </LoadGate>
    </div>
  );
}

export function WeekScreen() {
  const { route } = useApp();
  if (route.name !== "week") return null;
  return (
    <div className="pad">
      <header className="header" style={{ margin: "0 -16px" }}>
        <h1 className="title">{t("team.segment.week")}</h1>
      </header>
      <WeekBody monday={route.monday} />
    </div>
  );
}

export function EmployeeScreen() {
  const { route, epoch, bump, back, navigate, openSheet, toast } = useApp();
  const id = route.name === "employee" ? route.id : "";
  const today = stockholmToday();
  const monday = mondayOf(today);
  const load = useLoad(async () => {
    const [detail, shifts, tasks] = await Promise.all([
      api.employee(id),
      api.shifts({ employeeId: id, from: monday, to: addDays(monday, 6) }),
      api.tasks(),
    ]);
    return { detail, shifts, tasks };
  }, [id, epoch]);
  const [local, setLocal] = useState<Record<string, Task>>({});
  if (!id) return null;
  return (
    <LoadGate load={load}>
      {({ detail, shifts, tasks }) => {
        const people = new Map<string, Employee>([[detail.id, detail]]);
        const assigned = tasks.filter((task) => task.assigneeId === id).map((task) => local[task.id] ?? task);
        const open = assigned.filter((task) => task.status !== "done");
        return (
          <div className="pad">
            <header className="header header-stack" style={{ margin: "0 -16px" }}>
              <button type="button" className="icon-btn" aria-label={t("common.back")} onClick={back}><Icon name="back" /></button>
              <h1 className="nav-title">{detail.name}</h1>
              <button
                type="button"
                className="icon-btn"
                aria-label={t("common.more")}
                onClick={() => openSheet({
                  kind: "menu",
                  title: detail.name,
                  actions: [
                    { id: "edit", label: t("employee.edit"), run: () => openSheet({ kind: "employee", employee: detail }) },
                    {
                      id: "archive",
                      label: t("employee.archive"),
                      danger: true,
                      run: () => openSheet({
                        kind: "confirm",
                        title: t("employee.archive"),
                        body: t("employee.archiveBody", { name: detail.name }),
                        confirm: t("employee.archive"),
                        onConfirm: async () => {
                          await api.archiveEmployee(detail.id);
                          bump();
                          back();
                        },
                      }),
                    },
                  ],
                })}
              >
                <Icon name="more" />
              </button>
            </header>
            <div style={{ textAlign: "center", marginBottom: 12 }}>
              <div className="avatar" style={{ width: 72, height: 72, margin: "0 auto 8px", fontSize: 24 }}>{initials(detail.name)}</div>
              {detail.roleTitle ? <p className="muted" style={{ margin: 0 }}>{detail.roleTitle}</p> : null}
            </div>
            <div className="row" style={{ justifyContent: "center" }}>
              {detail.phone ? <a className="btn secondary inline" href={`tel:${detail.phone}`}><Icon name="phone" size={18} /> {t("employee.call")}</a> : <button type="button" className="btn secondary inline" disabled>{t("employee.call")}</button>}
              {detail.email ? <a className="btn secondary inline" href={`mailto:${detail.email}`}><Icon name="mail" size={18} /> {t("employee.email")}</a> : <button type="button" className="btn secondary inline" disabled>{t("employee.email")}</button>}
              <button type="button" className="btn secondary inline" onClick={() => navigate({ name: "note", id: "new", employeeId: detail.id })}>{t("employee.note")}</button>
            </div>
            <div className="spread">
              <h2 className="section-label">{t("employee.shiftsThisWeek")}</h2>
              <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "shift", employeeId: detail.id, date: today })}>{t("employee.addShift")}</button>
            </div>
            <div className="list">
              {shifts.map((shift) => (
                <button key={shift.id} type="button" className="card" style={{ textAlign: "left" }} onClick={() => openSheet({ kind: "shift", shift })}>
                  <strong>{localDate(new Date(shift.startsAt)) === today ? t("employee.today") : formatDay(shift.startsAt)}</strong>
                  <span className="muted"> {formatHm(shift.startsAt)}–{formatHm(shift.endsAt)}{spansNextDay(shift.startsAt, shift.endsAt) ? ` ${t("shift.overnight")}` : ""}</span>
                </button>
              ))}
            </div>
            <div className="spread">
              <h2 className="section-label">Tilldelade uppgifter · {svCount(open.length, "öppen", "öppna")}</h2>
              <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "quick", tab: "task", assigneeId: detail.id })}>{t("employee.assign")}</button>
            </div>
            <div className="list">
              {assigned.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  today={today}
                  people={people}
                  onOpen={() => openSheet({ kind: "task", task })}
                  onToggle={() => toggleTask(task, setLocal, bump, toast)}
                  onDelete={() => deleteTask(task, bump, toast)}
                />
              ))}
            </div>
            <div className="spread">
              <h2 className="section-label">Anteckningar · {svCount(detail.latestNotes.length, "anteckning", "anteckningar")}</h2>
              <button type="button" className="btn ghost inline" onClick={() => navigate({ name: "notes", employeeId: detail.id })}>{t("common.seeAll")}</button>
            </div>
            <div className="list">
              {detail.latestNotes.slice(0, 3).map((note) => (
                <button key={note.id} type="button" className="note-card" onClick={() => navigate({ name: "note", id: note.id, employeeId: detail.id })}>
                  <strong>{note.title || note.body.split("\n")[0]}</strong>
                  <span className="muted">{formatDay(note.updatedAt)}</span>
                </button>
              ))}
            </div>
          </div>
        );
      }}
    </LoadGate>
  );
}

export function PresetsScreen() {
  const { epoch, back, openSheet, bump, toast } = useApp();
  const load = useLoad(() => api.templates(), [epoch]);
  return (
    <div className="pad">
      <header className="header header-stack" style={{ margin: "0 -16px" }}>
        <button type="button" className="icon-btn" aria-label={t("common.back")} onClick={back}><Icon name="back" /></button>
        <h1 className="nav-title">{t("presets.title")}</h1>
        <button type="button" className="icon-btn accent" aria-label={t("presets.add")} onClick={() => openSheet({ kind: "template" })}><Icon name="plus" /></button>
      </header>
      <LoadGate load={load}>
        {(items) => items.length === 0 ? (
          <EmptyState icon={<Icon name="calendar" />} title={t("presets.empty.title")} action={<button type="button" className="btn primary" onClick={() => openSheet({ kind: "template" })}>{t("presets.add")}</button>} />
        ) : (
          <div className="list">
            {items.map((tpl) => {
              const night = tpl.overnight || templateOvernight(tpl.startTime, tpl.endTime);
              return (
                <SwipeRow
                  key={tpl.id}
                  label={t("common.delete")}
                  onDelete={async () => {
                    try {
                      await api.deleteTemplate(tpl.id);
                      bump();
                      toast(t("common.delete"), async () => {
                        await api.createTemplate({ name: tpl.name, startTime: hm(tpl.startTime), endTime: hm(tpl.endTime), location: tpl.location });
                        bump();
                      });
                    } catch (err) { toast(errorText(err)); }
                  }}
                >
                  <button type="button" className="preset" style={{ width: "100%", border: 0 }} onClick={() => openSheet({ kind: "template", template: tpl })}>
                    <strong>{tpl.name}</strong>
                    <span className="muted">{hm(tpl.startTime)}–{hm(tpl.endTime)}{night ? ` ${t("shift.overnight")}` : ""}</span>
                  </button>
                </SwipeRow>
              );
            })}
          </div>
        )}
      </LoadGate>
    </div>
  );
}
