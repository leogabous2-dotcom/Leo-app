import { useMemo, useState } from "react";
import { api, errorText } from "../api/client";
import type { Employee, Task } from "../api/types";
import { useApp } from "../app/context";
import { useLoad } from "../app/useLoad";
import { Icon } from "../components/Icons";
import { EmptyState, LoadGate, Segmented, SwipeRow } from "../components/Ui";
import { initials } from "../lib/text";
import { compareTasks, isOverdue, onTodayList } from "../lib/tasks";
import { addDays, compactClock, formatDay, formatHm, isOngoing, localDate, spansNextDay, stockholmToday } from "../lib/time";
import { svCount, t } from "../strings";

export function TodayScreen() {
  const { route, navigate, epoch, bump, toast, openSheet, user } = useApp();
  const date = route.name === "today" ? route.date : stockholmToday();
  const load = useLoad(async () => {
    const [today, tasks, employees] = await Promise.all([
      api.today(date),
      api.tasks(),
      api.employees({ active: "true" }),
    ]);
    return { today, tasks, employees };
  }, [date, epoch]);
  const [segment, setSegment] = useState<"today" | "all">("today");
  const [local, setLocal] = useState<Record<string, Task>>({});

  return (
    <LoadGate load={load}>
      {({ today, tasks, employees }) => {
        const people = new Map(employees.map((e) => [e.id, e]));
        const merged = tasks.map((task) => local[task.id] ?? task);
        const openCount = merged.filter((task) => task.status !== "done" && onTodayList(task, date)).length;
        const visible = (segment === "today" ? merged.filter((task) => onTodayList(task, date)) : merged)
          .slice()
          .sort((a, b) => compareTasks(a, b, date));
        const empty = segment === "today" && today.shifts.length === 0 && visible.length === 0;
        return (
          <div className="pad">
            <header className="header" style={{ margin: "0 -16px" }}>
              <div className="header-text">
                <h1 className="title">{date === stockholmToday() ? t("today.title") : formatDay(date)}</h1>
                <p className="muted" style={{ margin: "2px 0 0" }}>{formatDay(date)} · {svCount(openCount, "öppen uppgift", "öppna uppgifter")}</p>
              </div>
              <div className="row">
                <label className="icon-btn" aria-label={t("today.calendar")}>
                  <Icon name="calendar" />
                  <input
                    className="sr-only"
                    type="date"
                    value={date}
                    onChange={(e) => e.target.value && navigate({ name: "today", date: e.target.value }, "replace")}
                  />
                </label>
                <button type="button" className="icon-btn" aria-label={t("today.account")} onClick={() => openSheet({ kind: "account" })}>
                  <span className="avatar" style={{ width: 36, height: 36 }}>{initials(user.name)}</span>
                </button>
              </div>
            </header>

            <div className="spread">
              <h2 className="section-label" style={{ margin: 0 }}>{t("today.onShift", { n: today.shifts.length })}</h2>
              <button type="button" className="btn ghost inline" onClick={() => navigate({ name: "week", monday: mondayOfSafe(date) })}>{t("today.weekLink")}</button>
            </div>
            {today.shifts.length ? (
              <div className="hscroll" style={{ marginTop: 8 }}>
                {today.shifts.map((shift) => {
                  const person = people.get(shift.employeeId);
                  const night = spansNextDay(shift.startsAt, shift.endsAt);
                  return (
                    <button key={shift.id} type="button" className="shift-chip today" onClick={() => openSheet({ kind: "shift", shift })}>
                      {person?.name ?? t("shift.field.employee")} {compactClock(formatHm(shift.startsAt))}–{compactClock(formatHm(shift.endsAt))}
                      {night ? ` ${t("shift.overnight")}` : ""}
                      {isOngoing(shift.startsAt, shift.endsAt) ? <span>{t("today.now")}</span> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {today.events.length ? (
              <>
                <h2 className="section-label">{t("today.events")}</h2>
                <div className="list">
                  {today.events.map((event) => (
                    <div key={event.id} className="card">
                      <strong>{event.title}</strong>
                      <div className="muted">{formatHm(event.startsAt)}{event.endsAt ? `–${formatHm(event.endsAt)}` : ""}{event.location ? ` · ${event.location}` : ""}</div>
                    </div>
                  ))}
                </div>
              </>
            ) : null}

            <div className="spread" style={{ marginTop: 16 }}>
              <h2 className="section-label" style={{ margin: 0 }}>{t("today.tasks")}</h2>
            </div>
            <div style={{ margin: "8px 0 12px" }}>
              <Segmented
                label={t("today.tasks")}
                value={segment}
                onChange={setSegment}
                options={[{ value: "today", label: t("today.segment.today") }, { value: "all", label: t("today.segment.all") }]}
              />
            </div>

            {empty ? (
              <EmptyState
                icon={<Icon name="check" />}
                title={t("today.empty.title")}
                body={t("today.empty.body")}
                action={<button type="button" className="btn primary" onClick={() => openSheet({ kind: "quick", tab: "task", date })}>{t("today.empty.addTask")}</button>}
                secondary={<button type="button" className="btn ghost" onClick={() => openSheet({ kind: "shift", date })}>{t("today.empty.addShift")}</button>}
              />
            ) : visible.length === 0 ? (
              <p className="muted">{t("today.empty.title")}</p>
            ) : (
              <div className="list">
                {visible.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    today={date}
                    people={people}
                    onOpen={() => openSheet({ kind: "task", task })}
                    onToggle={() => toggleTask(task, setLocal, bump, toast)}
                    onDelete={() => deleteTask(task, bump, toast)}
                  />
                ))}
              </div>
            )}
            {date !== stockholmToday() ? (
              <button type="button" className="btn ghost" onClick={() => navigate({ name: "today", date: stockholmToday() }, "replace")}>{t("today.segment.today")}</button>
            ) : null}
          </div>
        );
      }}
    </LoadGate>
  );
}

function mondayOfSafe(date: string) {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const utc = new Date(Date.UTC(y, m - 1, d));
  const day = utc.getUTCDay() || 7;
  return addDays(date, 1 - day);
}

export function TaskRow({ task, today, people, onOpen, onToggle, onDelete }: {
  task: Task;
  today: string;
  people: Map<string, Employee>;
  onOpen: () => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const done = task.status === "done";
  const overdue = isOverdue(task, today);
  const assignee = task.assigneeId ? people.get(task.assigneeId) : undefined;
  const meta = taskMeta(task, today);
  return (
    <SwipeRow onDelete={onDelete} label={t("common.delete")}>
      <div className={done ? "task done" : "task"}>
        <button
          type="button"
          className="check"
          role="checkbox"
          aria-checked={done}
          aria-label={done ? t("task.markOpen", { title: task.title }) : t("task.markDone", { title: task.title })}
          onClick={onToggle}
        >
          <span className="check-box">{done ? <Icon name="check" size={16} /> : null}</span>
        </button>
        <span className={`bar ${task.priority}`} aria-hidden="true" />
        <button type="button" className="task-open" onClick={onOpen}>
          <span className="task-title">{task.title}</span>
          <span className="task-meta">
            {meta ? <span>{meta}</span> : null}
            {overdue ? <span className="badge warn">{t("task.overdue", { date: formatDay(task.dueAt ?? today) })}</span> : null}
            {task.priority === "high" && !done ? <span className="badge high">{t("task.priority.high")}</span> : null}
            <span>{assignee ? assignee.name : t("common.me")}</span>
          </span>
        </button>
      </div>
    </SwipeRow>
  );
}

function taskMeta(task: Task, today: string): string {
  if (task.status === "done" && task.completedAt) {
    const completed = localDate(new Date(task.completedAt));
    return completed === today ? t("task.doneAt", { time: formatHm(task.completedAt) }) : t("task.doneOn", { date: formatDay(task.completedAt) });
  }
  if (!task.dueAt) return "";
  if (isOverdue(task, today)) return "";
  if (!task.allDay) return t("task.dueTime", { time: formatHm(task.dueAt) });
  return localDate(new Date(task.dueAt)) === today ? t("task.dueToday") : formatDay(task.dueAt);
}

export async function toggleTask(task: Task, setLocal: (fn: (m: Record<string, Task>) => Record<string, Task>) => void, bump: () => void, toast: (m: string, u?: () => void) => void) {
  const next = task.status === "done" ? "todo" : "done";
  setLocal((m) => ({ ...m, [task.id]: { ...task, status: next, completedAt: next === "done" ? new Date().toISOString() : null } }));
  try {
    const saved = await api.patchTask(task.id, { status: next });
    setLocal((m) => ({ ...m, [task.id]: saved }));
    bump();
    if (next === "done") {
      toast(t("task.doneAt", { time: formatHm(saved.completedAt ?? new Date()) }), async () => {
        const reopened = await api.patchTask(task.id, { status: "todo" });
        setLocal((m) => ({ ...m, [task.id]: reopened }));
        bump();
      });
    }
  } catch (err) {
    setLocal((m) => ({ ...m, [task.id]: task }));
    toast(errorText(err));
  }
}

export async function deleteTask(task: Task, bump: () => void, toast: (m: string, u?: () => void) => void) {
  try {
    await api.deleteTask(task.id);
    bump();
    toast(t("task.delete"), async () => {
      await api.createTask({
        title: task.title,
        description: task.description,
        priority: task.priority,
        assigneeId: task.assigneeId,
        allDay: task.allDay,
        dueAt: task.dueAt ? (task.allDay ? localDate(new Date(task.dueAt)) : task.dueAt) : null,
        status: task.status === "done" ? "done" : "todo",
      });
      bump();
    });
  } catch (err) {
    toast(errorText(err));
  }
}

export function usePeople(employees: Employee[]) {
  return useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
}
