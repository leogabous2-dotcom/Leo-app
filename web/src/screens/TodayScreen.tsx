import { useState } from "react";
import { api, errorText, isLocalMode } from "../api/client";
import type { Employee, Task } from "../api/types";
import { useApp } from "../app/context";
import { useLoad } from "../app/useLoad";
import { Icon } from "../components/Icons";
import { LoadGate, SearchButton, Segmented, SwipeRow } from "../components/Ui";
import { celebrationsFor } from "../lib/celebrations";
import { compareTasks, isOverdue, onTodayList } from "../lib/tasks";
import { formatDay, formatHm, localDate, stockholmToday } from "../lib/time";
import { t } from "../strings";
import { FollowUpCard } from "./FollowUpsScreen";
import { absenceLabel } from "./forms";

export function TodayScreen() {
  const { route, navigate, epoch, bump, toast, openSheet, openSearch } = useApp();
  const date = route.name === "today" ? route.date : stockholmToday();
  const load = useLoad(async () => {
    const [board, tasks, employees, areas, checklist] = await Promise.all([
      api.today(date),
      api.tasks(),
      api.employees(),
      api.workAreas(),
      api.checklist(date),
    ]);
    return { board, tasks, employees, areas, checklist };
  }, [date, epoch]);
  const [segment, setSegment] = useState<"today" | "all">("today");

  async function copyHandover() {
    try {
      const text = await api.handover(date);
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const el = document.createElement("textarea");
        el.value = text;
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        el.remove();
      }
      toast(t("today.copied"));
    } catch (err) {
      toast(errorText(err, t("today.copyFailed")));
    }
  }

  return (
    <LoadGate load={load}>
      {({ board, tasks, employees, areas, checklist }) => {
        const people = new Map(employees.map((employee) => [employee.id, employee]));
        const visible = (segment === "today" ? tasks.filter((task) => onTodayList(task, date)) : tasks)
          .slice()
          .sort((a, b) => compareTasks(a, b, date));
        return (
          <div className="pad">
            <header className="header" style={{ margin: "0 -16px" }}>
              <div className="header-text">
                <h1 className="title">{date === stockholmToday() ? t("today.title") : formatDay(date)}</h1>
                <p className="muted" style={{ margin: "2px 0 0" }}>{formatDay(date)}</p>
              </div>
              <div className="row">
                <label className="icon-btn" aria-label={t("today.calendar")}>
                  <Icon name="calendar" />
                  <input className="sr-only" lang="sv-SE" type="date" value={date} onChange={(e) => e.target.value && navigate({ name: "today", date: e.target.value }, "replace")} />
                </label>
                <SearchButton onClick={openSearch} />
                <button type="button" className="icon-btn" aria-label={t("today.settings")} onClick={() => openSheet({ kind: isLocalMode ? "backup" : "account" })}>
                  <Icon name="gear" />
                </button>
              </div>
            </header>

            {(() => {
              const celebrations = celebrationsFor(employees, date);
              if (celebrations.length === 0) return null;
              return (
                <div className="celebrate-stack">
                  {celebrations.map((item) => (
                    <div key={`${item.kind}-${item.employeeId}`} className="banner in celebrate" role="status">{item.label}</div>
                  ))}
                </div>
              );
            })()}

            <h2 className="section-label">{t("today.followUps")}</h2>
            {board.followUps.length === 0 ? <p className="muted">{t("today.followEmpty")}</p> : (
              <div className="list">
                {board.followUps.map((item) => <FollowUpCard key={item.id} item={item} employees={employees} areas={areas} />)}
              </div>
            )}

            <h2 className="section-label">{t("today.areas")}</h2>
            <div className="banner in" role="status">
              <strong>{t("today.absence")}</strong>
              {board.absences.length === 0 ? <span className="muted">{t("today.absenceNone")}</span> : (
                <div className="pill-row">
                  {board.absences.map((absence) => (
                    <span key={absence.id} className="badge">{people.get(absence.employeeId)?.name ?? "Agent"} · {absenceLabel(absence.kind)}</span>
                  ))}
                </div>
              )}
            </div>
            <div className="list" style={{ marginTop: 8 }}>
              {board.areas.length === 0 ? <p className="muted">{t("today.areasEmpty")}</p> : board.areas.map((row) => {
                const present = row.people.filter((person) => !person.absent);
                const away = row.people.filter((person) => person.absent);
                return (
                  <article key={row.area.id || "none"} className="card area-card">
                    <div className="spread">
                      <strong>{row.area.name}</strong>
                      {row.understaffed ? <span className="badge high">{t("today.understaffed")}</span> : null}
                    </div>
                    <p className="muted" style={{ margin: 0 }}>
                      {row.area.minStaff > 0 ? t("today.coverage", { n: row.assignedCount, min: row.area.minStaff }) : null}
                      {row.area.minStaff > 0 ? " · " : ""}
                      {present.length ? present.map((person) => `${person.employee.name}${person.late ? ` (${t("absence.late")})` : ""}`).join(", ") : t("today.noOne")}
                      {away.length ? ` · ${away.map((person) => `${person.employee.name} (${t("today.absentMark")})`).join(", ")}` : ""}
                    </p>
                  </article>
                );
              })}
            </div>

            <div className="spread" style={{ marginTop: 8 }}>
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
            {visible.length === 0 ? <p className="muted">{t("today.tasksEmpty")}</p> : (
              <div className="list">
                {visible.map((task) => (
                  <TaskRow key={task.id} task={task} date={date} people={people} onChange={bump} />
                ))}
              </div>
            )}

            <h2 className="section-label">{t("today.routines")}</h2>
            <div className="stack">
              {checklist.templates.map((tpl) => (
                <section key={tpl.id} className="card">
                  <div className="spread">
                    <strong>{tpl.title}</strong>
                    <span className="switch-hit">
                      <button
                        type="button"
                        className="switch"
                        role="switch"
                        aria-checked={tpl.enabled}
                        aria-label={tpl.title}
                        onClick={() => { void api.setChecklistEnabled(tpl.id, !tpl.enabled).then(bump).catch((err) => toast(errorText(err))); }}
                      >
                        <i />
                      </button>
                    </span>
                  </div>
                  {tpl.enabled ? tpl.items.map((item) => (
                    <label key={item.id} className="check-line">
                      <button
                        type="button"
                        className="check"
                        aria-checked={item.done}
                        aria-label={item.label}
                        onClick={() => { void api.setChecklistItem(date, item.id, !item.done).then(bump).catch((err) => toast(errorText(err))); }}
                      >
                        <span className="check-box">{item.done ? <Icon name="check" size={16} /> : null}</span>
                      </button>
                      <span className={item.done ? "done-title" : ""}>{item.label}</span>
                    </label>
                  )) : null}
                </section>
              ))}
              <button type="button" className="btn secondary" onClick={() => void copyHandover()}>{t("today.copyHandover")}</button>
            </div>
          </div>
        );
      }}
    </LoadGate>
  );
}

function TaskRow({ task, date, people, onChange }: { task: Task; date: string; people: Map<string, Employee>; onChange: () => void }) {
  const { openSheet, toast } = useApp();
  const done = task.status === "done";
  const overdue = isOverdue(task, date);
  const person = task.assigneeId ? people.get(task.assigneeId) : undefined;
  const when = !task.dueAt
    ? ""
    : task.allDay
      ? (localDate(new Date(task.dueAt)) === date ? t("task.dueToday") : formatDay(task.dueAt))
      : t("task.dueTime", { time: formatHm(task.dueAt) });

  async function toggle() {
    try {
      await api.patchTask(task.id, { status: done ? "todo" : "done" });
      onChange();
    } catch (err) {
      toast(errorText(err));
    }
  }

  async function remove() {
    try {
      await api.deleteTask(task.id);
      onChange();
      toast(t("task.deleted"), async () => {
        await api.createTask({
          title: task.title,
          description: task.description,
          priority: task.priority,
          assigneeId: task.assigneeId,
          allDay: task.allDay,
          dueAt: task.dueAt ? (task.allDay ? localDate(new Date(task.dueAt)) : task.dueAt) : null,
        });
        onChange();
      });
    } catch (err) {
      toast(errorText(err));
    }
  }

  return (
    <SwipeRow onDelete={() => void remove()} label={t("common.delete")}>
      <div className={done ? "task done" : "task"}>
        <button type="button" className="check" aria-checked={done} aria-label={t(done ? "task.markOpen" : "task.markDone", { title: task.title })} onClick={() => void toggle()}>
          <span className="check-box">{done ? <Icon name="check" size={16} /> : null}</span>
        </button>
        <span className={`bar ${task.priority}`} />
        <button type="button" className="task-open" onClick={() => openSheet({ kind: "task", task })}>
          <span className="task-title">{task.title}</span>
          <span className="task-meta">
            {when ? <span>{when}</span> : null}
            {overdue && task.dueAt ? <span className="badge">{t("task.overdue", { date: formatDay(task.dueAt) })}</span> : null}
            {task.priority === "high" ? <span className="badge high">{t("task.priority.high")}</span> : null}
            {person ? <span>{person.name}</span> : null}
          </span>
        </button>
      </div>
    </SwipeRow>
  );
}
