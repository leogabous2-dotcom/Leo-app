import { useState } from "react";
import { api, errorText } from "../api/client";
import type { Employee, KpiEntry } from "../api/types";
import { useApp } from "../app/context";
import type { TeamView } from "../app/router";
import { useLoad } from "../app/useLoad";
import { Icon } from "../components/Icons";
import { EmptyState, LoadGate, SearchButton, SearchField, Segmented, Switch } from "../components/Ui";
import { formatBirthday, formatStartDate } from "../lib/celebrations";
import { needsCoachingFollowUp, rubricSummary } from "../lib/coaching";
import {
  formatAht, formatKpiDelta, kpiSeries, kpiTrend, lastSparkValues, sparklinePoints, teamKpiSnapshot, type KpiMetric,
} from "../lib/kpi";
import { onboardingProgress } from "../lib/onboarding";
import { initials } from "../lib/text";
import { addDays, compactClock, dayOfMonth, formatDay, formatHm, formatWeekRange, isoWeek, localDate, mondayOf, spansNextDay, stockholmToday, weekdayShort } from "../lib/time";
import { svCount, t } from "../strings";
import { EmployeeSkills, SkillMatrix } from "./Drop3Screens";
import { absenceLabel, coachLabel, sessionKindLabel } from "./forms";

function Sparkline({ values, label }: { values: number[]; label: string }) {
  const points = sparklinePoints(values);
  if (!points) return null;
  return (
    <svg className="spark" viewBox="0 0 72 24" width="72" height="24" role="img" aria-label={label}>
      <polyline fill="none" stroke="currentColor" strokeWidth="2" points={points} />
    </svg>
  );
}

function metricLabel(metric: KpiMetric): string {
  if (metric === "csat") return t("kpi.csat");
  if (metric === "fcr") return t("kpi.fcr");
  return t("kpi.aht");
}

function formatMetric(metric: KpiMetric, value: number | null): string {
  if (value == null) return t("kpi.noValue");
  if (metric === "aht") return formatAht(value);
  return `${Math.round(value * 10) / 10} %`;
}

function KpiTile({ metric, entries }: { metric: KpiMetric; entries: KpiEntry[] }) {
  const series = kpiSeries(entries, metric);
  const trend = kpiTrend(series, metric === "aht");
  const arrow = trend.direction === "up" ? "↑" : trend.direction === "down" ? "↓" : trend.direction === "flat" ? "→" : "";
  const trendWord = trend.direction === "up" ? t("kpi.up") : trend.direction === "down" ? t("kpi.down") : t("kpi.flat");
  const quality = trend.improved == null ? trendWord : trend.improved ? t("kpi.better") : t("kpi.worse");
  const deltaText = trend.delta == null ? "" : formatKpiDelta(metric, trend.delta);
  const accessible = trend.delta == null
    ? `${metricLabel(metric)} ${formatMetric(metric, trend.latest)}`
    : t("kpi.vsPrevious", { metric: metricLabel(metric), delta: `${arrow} ${deltaText}`.trim(), trend: quality });
  return (
    <div className="kpi-tile">
      <span className="muted">{metricLabel(metric)}</span>
      {metric === "aht" ? <span className="muted kpi-hint">{t("kpi.lowerBetter")}</span> : null}
      <strong>{formatMetric(metric, trend.latest)}</strong>
      {trend.delta != null ? (
        <span className="kpi-delta" aria-label={accessible}>
          <span aria-hidden="true">{arrow} {deltaText}</span>
        </span>
      ) : <span className="sr-only">{accessible}</span>}
      <Sparkline values={lastSparkValues(series)} label={metricLabel(metric)} />
    </div>
  );
}

export function TeamScreen() {
  const { route, navigate, openSheet, epoch, openSearch } = useApp();
  const view: TeamView = route.name === "team" ? route.view : "agents";
  const monday = route.name === "team" ? route.monday : mondayOf(stockholmToday());
  const today = stockholmToday();
  const load = useLoad(async () => {
    const from = addDays(monday, -1);
    const to = addDays(monday, 8);
    const [employees, areas, shifts, absences, kpiEntries] = await Promise.all([
      api.employees(),
      api.workAreas(),
      api.shifts({ from, to }),
      api.absences(),
      api.kpiEntries(),
    ]);
    return { employees, areas, shifts, absences, kpiEntries };
  }, [monday, epoch]);
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [kpiDays, setKpiDays] = useState<7 | 30>(7);
  const [showTeamKpi, setShowTeamKpi] = useState(true);

  function setView(next: TeamView) {
    navigate({ name: "team", view: next, monday }, "replace");
  }

  return (
    <LoadGate load={load}>
      {({ employees, areas, shifts, absences, kpiEntries }) => {
        const teamKpi = teamKpiSnapshot(kpiEntries, today, kpiDays);
        const active = employees.filter((employee) => employee.active);
        const q = query.trim().toLocaleLowerCase("sv");
        const agents = employees.filter((employee) => {
          if (!showArchived && !employee.active) return false;
          if (!q) return true;
          return `${employee.name} ${employee.roleTitle ?? ""} ${employee.skills}`.toLocaleLowerCase("sv").includes(q);
        });
        const areaNames = new Map(areas.map((area) => [area.id, area.name]));
        return (
          <div className="pad stack">
            <header className="header" style={{ margin: "0 -16px" }}>
              <div>
                <h1 className="title">{t("team.title")}</h1>
                <p className="muted" style={{ margin: "2px 0 0" }}>{svCount(active.length, "agent", "agenter")}</p>
              </div>
              <div className="row">
                <SearchButton onClick={openSearch} />
                {view === "agents" ? (
                  <button type="button" className="icon-btn" aria-label={t("team.addAgent")} onClick={() => openSheet({ kind: "employee" })}><Icon name="plus" /></button>
                ) : view === "areas" ? (
                  <button type="button" className="icon-btn" aria-label={t("area.add")} onClick={() => openSheet({ kind: "area" })}><Icon name="plus" /></button>
                ) : view === "absences" ? (
                  <button type="button" className="icon-btn" aria-label={t("absence.add")} onClick={() => openSheet({ kind: "absence" })}><Icon name="plus" /></button>
                ) : view === "week" ? (
                  <button type="button" className="icon-btn" aria-label={t("week.addShift")} onClick={() => openSheet({ kind: "shift", date: monday === mondayOf(today) ? today : monday })}><Icon name="plus" /></button>
                ) : null}
              </div>
            </header>
            <Segmented
              dense
              label={t("team.title")}
              value={view}
              onChange={setView}
              options={[
                { value: "agents", label: t("team.segment.agents") },
                { value: "week", label: t("team.segment.week") },
                { value: "skills", label: t("team.segment.skills") },
              ]}
            />
            {view === "agents" ? (
              <div className="wrap">
                <button type="button" className="chip" onClick={() => setView("areas")}>{t("team.areasLink")}</button>
                <button type="button" className="chip" onClick={() => setView("absences")}>{t("team.absencesLink")}</button>
              </div>
            ) : null}

            {view === "agents" ? (
              <>
                <div className="card stack">
                  <div className="spread">
                    <h2 className="section-label" style={{ margin: 0 }}>{t("kpi.teamTitle")}</h2>
                    <button type="button" className="btn ghost inline" onClick={() => setShowTeamKpi((v) => !v)}>{showTeamKpi ? t("common.close") : t("common.seeAll")}</button>
                  </div>
                  {showTeamKpi ? (
                    <>
                      <div className="wrap">
                        <button type="button" className="chip" aria-pressed={kpiDays === 7} onClick={() => setKpiDays(7)}>{t("kpi.days7")}</button>
                        <button type="button" className="chip" aria-pressed={kpiDays === 30} onClick={() => setKpiDays(30)}>{t("kpi.days30")}</button>
                      </div>
                      <p className="muted" style={{ margin: 0 }}>{teamKpi.source === "team" ? t("kpi.teamSource") : t("kpi.averageSource")}</p>
                      <div className="kpi-grid">
                        <div className="kpi-tile"><span className="muted">{t("kpi.csat")}</span><strong>{formatMetric("csat", teamKpi.csat)}</strong></div>
                        <div className="kpi-tile"><span className="muted">{t("kpi.fcr")}</span><strong>{formatMetric("fcr", teamKpi.fcr)}</strong></div>
                        <div className="kpi-tile"><span className="muted">{t("kpi.aht")}</span><strong>{formatMetric("aht", teamKpi.ahtSeconds)}</strong></div>
                      </div>
                      <button type="button" className="btn secondary" onClick={() => openSheet({ kind: "kpi", employeeId: null })}>{t("kpi.add")}</button>
                    </>
                  ) : null}
                </div>
                <SearchField label={t("team.search")} value={query} onChange={setQuery} />
                <button type="button" className="btn ghost" onClick={() => setShowArchived((v) => !v)}>{showArchived ? t("team.hideArchived") : t("team.showArchived")}</button>
                {agents.length === 0 ? (
                  <EmptyState icon={<Icon name="team" />} title={q ? t("state.noResults", { query }) : t("team.empty.title")} action={<button type="button" className="btn primary" onClick={() => openSheet({ kind: "employee" })}>{t("team.empty.action")}</button>} />
                ) : (
                  <div className="list">
                    {agents.map((employee) => (
                      <button key={employee.id} type="button" className="person" onClick={() => navigate({ name: "employee", id: employee.id })}>
                        <span className="avatar">{initials(employee.name)}</span>
                        <span>
                          <strong>{employee.name}</strong>
                          <span className="muted" style={{ display: "block" }}>{employee.roleTitle || t("agent.field.role")}</span>
                          <span className="muted" style={{ display: "block" }}>{t("agent.lastOneOnOne")}: {employee.lastOneOnOneOn ? formatDay(employee.lastOneOnOneOn) : t("agent.lastNever")}</span>
                        </span>
                        <span>
                          {employee.oneOnOneOverdue && !employee.lastOneOnOneOn ? <span className="badge warn">{t("agent.oneOnOneNever")}</span> : null}
                          {employee.oneOnOneOverdue && employee.lastOneOnOneOn ? <span className="badge high">{t("agent.oneOnOneDue")}</span> : null}
                          {!employee.active ? <span className="badge">{t("team.archived")}</span> : null}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : null}

            {view === "skills" ? <SkillMatrix employees={employees} areas={areas} /> : null}

            {view === "areas" ? (
              <div className="list">
                {areas.length === 0 ? <p className="muted">{t("area.empty")}</p> : areas.map((area) => (
                  <button key={area.id} type="button" className="card" style={{ textAlign: "left", width: "100%" }} onClick={() => openSheet({ kind: "area", area })}>
                    <div className="spread">
                      <strong>{area.name}</strong>
                      {area.archived ? <span className="badge">{t("team.archived")}</span> : <span className="badge">{t("area.minLabel", { n: area.minStaff })}</span>}
                    </div>
                  </button>
                ))}
              </div>
            ) : null}

            {view === "week" ? (
              <>
                <div className="spread">
                  <button type="button" className="icon-btn" aria-label={t("week.previous")} onClick={() => navigate({ name: "team", view: "week", monday: addDays(monday, -7) }, "replace")}>‹</button>
                  <div style={{ textAlign: "center" }}>
                    <strong>{t("week.title", { n: isoWeek(monday), range: formatWeekRange(monday) })}</strong>
                    <div><button type="button" className="btn ghost inline" onClick={() => navigate({ name: "team", view: "week", monday: mondayOf(today) }, "replace")}>{t("week.thisWeek")}</button></div>
                  </div>
                  <button type="button" className="icon-btn" aria-label={t("week.next")} onClick={() => navigate({ name: "team", view: "week", monday: addDays(monday, 7) }, "replace")}>›</button>
                </div>
                <button type="button" className="btn ghost" onClick={() => navigate({ name: "presets" })}>{t("team.managePresets")}</button>
                <div>
                  {Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map((day) => {
                    const rows = shifts.filter((shift) => localDate(new Date(shift.startsAt)) === day);
                    return (
                      <div key={day} className="day-row">
                        <div className="day-col">
                          <span className="day-name">{weekdayShort(day)}</span>
                          <button type="button" className={day === today ? "day-num today" : "day-num"} aria-label={formatDay(day)} onClick={() => openSheet({ kind: "shift", date: day })}>{dayOfMonth(day)}</button>
                        </div>
                        <div className="wrap">
                          {rows.length === 0 ? <span className="muted">{t("week.emptyDay")}</span> : rows.map((shift) => {
                            const person = employees.find((employee) => employee.id === shift.employeeId);
                            const night = spansNextDay(shift.startsAt, shift.endsAt);
                            const area = shift.workAreaId ? areaNames.get(shift.workAreaId) : "";
                            const off = absences.find((absence) => absence.employeeId === shift.employeeId && absence.startsOn <= day && absence.endsOn >= day);
                            const mark = off ? (off.kind === "late" ? ` · ${t("absence.late")}` : ` · ${t("today.absentMark")}`) : "";
                            return (
                              <button key={shift.id} type="button" className="shift-chip" aria-current={day === today ? "date" : undefined} onClick={() => openSheet({ kind: "shift", shift })}>
                                {person?.name ?? t("shift.field.employee")} {compactClock(formatHm(shift.startsAt))}–{compactClock(formatHm(shift.endsAt))}
                                {night ? ` ${t("shift.overnight")}` : ""}
                                {area ? ` · ${area}` : ""}
                                {mark}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : null}

            {view === "absences" ? (
              absences.length === 0 ? <p className="muted">{t("absence.empty")}</p> : (
                <div className="list">
                  {absences.map((absence) => {
                    const person = employees.find((employee) => employee.id === absence.employeeId);
                    return (
                      <button key={absence.id} type="button" className="card" style={{ textAlign: "left", width: "100%" }} onClick={() => openSheet({ kind: "absence", absence })}>
                        <div className="spread">
                          <strong>{person?.name ?? t("shift.field.employee")}</strong>
                          <span className="badge">{absenceLabel(absence.kind)}</span>
                        </div>
                        <span className="muted">{formatDay(absence.startsOn)} – {formatDay(absence.endsOn)}{absence.note ? ` · ${absence.note}` : ""}</span>
                      </button>
                    );
                  })}
                </div>
              )
            ) : null}
          </div>
        );
      }}
    </LoadGate>
  );
}

export function EmployeeScreen() {
  const { route, navigate, back, openSheet, bump, epoch } = useApp();
  const id = route.name === "employee" ? route.id : "";
  const load = useLoad(() => api.employee(id), [id, epoch]);
  const areas = useLoad(() => api.workAreas(), [epoch]);
  const today = stockholmToday();
  const monday = mondayOf(today);

  return (
    <LoadGate load={load}>
      {(employee) => {
        const names = new Map((areas.data ?? []).map((area) => [area.id, area.name]));
        const weekShifts = employee.upcomingShifts.filter((shift) => {
          const day = localDate(new Date(shift.startsAt));
          return day >= monday && day <= addDays(monday, 6);
        });
        return (
          <div className="pad stack">
            <header className="header header-stack" style={{ margin: "0 -16px" }}>
              <button type="button" className="icon-btn" aria-label={t("common.back")} onClick={back}><Icon name="back" /></button>
              <h1 className="nav-title grow">{employee.name}</h1>
              <button type="button" className="icon-btn" aria-label={t("common.more")} onClick={() => openSheet({
                kind: "menu",
                title: employee.name,
                actions: [
                  { id: "edit", label: t("agent.edit"), run: () => openSheet({ kind: "employee", employee }) },
                  employee.active
                    ? { id: "archive", label: t("agent.archive"), danger: true, run: () => openSheet({
                      kind: "confirm",
                      title: t("agent.archive"),
                      body: t("agent.archiveBody", { name: employee.name }),
                      confirm: t("agent.archive"),
                      onConfirm: async () => { await api.archiveEmployee(employee.id); bump(); },
                    }) }
                    : { id: "restore", label: t("agent.restore"), run: () => { void api.restoreEmployee(employee.id).then(bump); } },
                ],
              })}><Icon name="more" /></button>
            </header>
            <div className="card">
              <div className="row">
                <span className="avatar">{initials(employee.name)}</span>
                <div>
                  <strong>{employee.name}</strong>
                  <div className="muted">{employee.roleTitle}</div>
                </div>
              </div>
              <p style={{ margin: "8px 0 0" }}>
                {employee.oneOnOneOverdue && !employee.lastOneOnOneOn ? <span className="badge warn">{t("agent.oneOnOneNever")}</span> : null}
                {employee.oneOnOneOverdue && employee.lastOneOnOneOn ? <span className="badge high">{t("agent.oneOnOneDue")}</span> : null}
                {" "}
                <span className="muted">{t("agent.lastOneOnOne")}: {employee.lastOneOnOneOn ? formatDay(employee.lastOneOnOneOn) : t("agent.lastNever")}</span>
              </p>
              {employee.birthday ? <p className="muted" style={{ margin: "8px 0 0" }}>{t("agent.birthday")}: {formatBirthday(employee.birthday)}</p> : null}
              {(employee.startDate ?? employee.startedOn) ? (
                <p className="muted" style={{ margin: "4px 0 0" }}>{t("agent.startDate")}: {formatStartDate(employee.startDate ?? employee.startedOn, today)}</p>
              ) : null}
              {employee.coachingSessions[0] ? (
                <p className="muted" style={{ margin: "4px 0 0" }}>{t("qa.latest")}: {formatDay(employee.coachingSessions[0].date)} · {sessionKindLabel(employee.coachingSessions[0].kind)}</p>
              ) : null}
              <div className="wrap" style={{ marginTop: 8 }}>
                {employee.phone ? <a className="btn secondary inline" href={`tel:${employee.phone}`}>{t("agent.call")}</a> : null}
                {employee.email ? <a className="btn secondary inline" href={`mailto:${employee.email}`}>{t("agent.email")}</a> : null}
                <button type="button" className="btn secondary inline" onClick={() => navigate({ name: "note", id: "new", employeeId: employee.id })}>{t("agent.note")}</button>
              </div>
            </div>
            <section>
              <h2 className="section-label">{t("agent.areas")}</h2>
              <div className="wrap">
                {employee.workAreaIds.length === 0 ? <span className="muted">{t("shift.noArea")}</span> : employee.workAreaIds.map((areaId) => (
                  <span key={areaId} className="badge accent">{names.get(areaId) ?? areaId}</span>
                ))}
              </div>
            </section>
            <EmployeeSkills employee={employee} areas={areas.data ?? []} />
            {employee.skills ? <section><h2 className="section-label">{t("agent.skills")}</h2><p style={{ margin: 0 }}>{employee.skills}</p></section> : null}
            {employee.goals ? <section><h2 className="section-label">{t("agent.goals")}</h2><p style={{ margin: 0 }}>{employee.goals}</p></section> : null}

            {(() => {
              const progress = onboardingProgress(employee.onboardingItems);
              const hide = employee.hideOnboardingWhenDone && progress.total > 0 && progress.done === progress.total;
              if (hide) return null;
              return (
                <section>
                  <div className="spread">
                    <h2 className="section-label" style={{ margin: 0 }}>{t("onboard.title")}</h2>
                    <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "onboarding", employeeId: employee.id, items: employee.onboardingItems })}>{t("onboard.edit")}</button>
                  </div>
                  <p style={{ margin: "8px 0" }}>{t("onboard.progress", progress)} · {t("onboard.percent", { percent: progress.percent })}</p>
                  <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent} aria-label={t("onboard.title")}>
                    <span style={{ width: `${progress.percent}%` }} />
                  </div>
                  {employee.onboardingItems.length === 0 ? (
                    <p className="muted">{t("onboard.empty")}</p>
                  ) : (
                    <div className="list" style={{ marginTop: 8 }}>
                      {employee.onboardingItems.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className="check-line"
                          aria-pressed={item.done}
                          onClick={() => { void api.patchOnboardingItem(item.id, { done: !item.done }).then(bump); }}
                        >
                          <span className="check" aria-checked={item.done} aria-hidden="true"><span className="check-box">{item.done ? "✓" : ""}</span></span>
                          <span className={item.done ? "done-title" : ""}>{item.label}{item.dueDayOffset != null ? ` · ${t("onboard.day", { n: item.dueDayOffset })}` : ""}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {employee.onboardingItems.length === 0 ? (
                    <button type="button" className="btn secondary" onClick={() => { void api.seedOnboarding(employee.id).then(bump); }}>{t("onboard.seed")}</button>
                  ) : null}
                  <Switch
                    checked={employee.hideOnboardingWhenDone}
                    onChange={(hidden) => { void api.setOnboardingHidden(employee.id, hidden).then(bump); }}
                    label={t("onboard.hide")}
                  />
                </section>
              );
            })()}

            <section>
              <div className="spread">
                <h2 className="section-label" style={{ margin: 0 }}>{t("qa.title")}</h2>
                <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "qa", employeeId: employee.id })}>{t("qa.add")}</button>
              </div>
              {employee.coachingSessions.length === 0 ? <p className="muted">{t("qa.empty")}</p> : (
                <div className="list" style={{ marginTop: 8 }}>
                  {employee.coachingSessions.map((session) => (
                    <article key={session.id} className="card">
                      <button type="button" className="plain-hit" onClick={() => openSheet({ kind: "qa", employeeId: employee.id, session })}>
                        <div className="spread">
                          <span className="badge accent">{sessionKindLabel(session.kind)}</span>
                          <span className="muted">{formatDay(session.date)}</span>
                        </div>
                        <p style={{ margin: "8px 0 0" }}>{session.notes}</p>
                        <div className="wrap" style={{ marginTop: 8 }}>
                          {session.score != null ? <span className="badge">{t("qa.scoreValue", { n: session.score })}</span> : null}
                          {session.caseId ? <span className="badge">{t("qa.case")} {session.caseId}</span> : null}
                        </div>
                        {rubricSummary(session.rubric) ? <p className="muted" style={{ margin: "8px 0 0" }}>{rubricSummary(session.rubric)}</p> : null}
                      </button>
                      {needsCoachingFollowUp(session) ? (
                        <button type="button" className="btn secondary" onClick={() => { void api.createCoachingFollowUp(session.id).then(bump).catch((err) => openSheet({ kind: "confirm", title: t("state.saveError"), body: errorText(err), confirm: t("common.close"), onConfirm: () => {} })); }}>{t("qa.makeFollowUp")}</button>
                      ) : null}
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="spread">
                <h2 className="section-label" style={{ margin: 0 }}>{t("kpi.title")}</h2>
                <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "kpi", employeeId: employee.id })}>{t("kpi.add")}</button>
              </div>
              <div className="kpi-grid" style={{ marginTop: 8 }}>
                <KpiTile metric="csat" entries={employee.kpiEntries} />
                <KpiTile metric="fcr" entries={employee.kpiEntries} />
                <KpiTile metric="aht" entries={employee.kpiEntries} />
              </div>
              {employee.kpiEntries.length === 0 ? <p className="muted">{t("kpi.empty")}</p> : (
                <div className="list" style={{ marginTop: 8 }}>
                  {employee.kpiEntries.map((entry) => (
                    <button key={entry.id} type="button" className="card" style={{ textAlign: "left" }} onClick={() => openSheet({ kind: "kpi", employeeId: employee.id, entry })}>
                      <strong>{formatDay(entry.date)}</strong>
                      <span className="muted" style={{ display: "block" }}>
                        {entry.csat != null ? `${t("kpi.csat")} ${entry.csat} %` : ""}
                        {entry.fcr != null ? ` · ${t("kpi.fcr")} ${entry.fcr} %` : ""}
                        {entry.ahtSeconds != null ? ` · ${t("kpi.aht")} ${formatAht(entry.ahtSeconds)}` : ""}
                        {entry.volume != null ? ` · ${entry.volume} ${t("kpi.volume").toLocaleLowerCase("sv")}` : ""}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="spread">
                <h2 className="section-label" style={{ margin: 0 }}>{t("agent.coaching")}</h2>
                <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "coaching", employeeId: employee.id })}>{t("agent.addCoaching")}</button>
              </div>
              {employee.coaching.length === 0 ? <p className="muted">{t("coach.empty")}</p> : (
                <div className="list" style={{ marginTop: 8 }}>
                  {employee.coaching.map((entry) => (
                    <article key={entry.id} className="card">
                      <div className="spread">
                        <span className="badge accent">{coachLabel(entry.kind)}</span>
                        <span className="muted">{formatDay(entry.occurredAt)}</span>
                      </div>
                      <p style={{ margin: "8px 0 0" }}>{entry.body}</p>
                      <button type="button" className="btn ghost" onClick={() => { void api.deleteCoaching(entry.id).then(bump).catch((err) => openSheet({ kind: "confirm", title: t("state.saveError"), body: errorText(err), confirm: t("common.close"), onConfirm: () => {} })); }}>{t("coach.delete")}</button>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="spread">
                <h2 className="section-label" style={{ margin: 0 }}>{t("agent.absences")}</h2>
                <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "absence", employeeId: employee.id })}>{t("agent.addAbsence")}</button>
              </div>
              {employee.absences.length === 0 ? <p className="muted">{t("absence.empty")}</p> : (
                <div className="list" style={{ marginTop: 8 }}>
                  {employee.absences.map((absence) => (
                    <button key={absence.id} type="button" className="card" style={{ textAlign: "left" }} onClick={() => openSheet({ kind: "absence", absence, employeeId: employee.id })}>
                      <strong>{absenceLabel(absence.kind)}</strong>
                      <span className="muted" style={{ display: "block" }}>{formatDay(absence.startsOn)} – {formatDay(absence.endsOn)}{absence.note ? ` · ${absence.note}` : ""}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="spread">
                <h2 className="section-label" style={{ margin: 0 }}>{t("agent.shifts")}</h2>
                <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "shift", employeeId: employee.id, date: today })}>{t("agent.addShift")}</button>
              </div>
              {weekShifts.length === 0 ? <p className="muted">{t("week.emptyDay")}</p> : (
                <div className="wrap" style={{ marginTop: 8 }}>
                  {weekShifts.map((shift) => (
                    <button key={shift.id} type="button" className="shift-chip" onClick={() => openSheet({ kind: "shift", shift, employeeId: employee.id })}>
                      {formatDay(shift.startsAt)} {formatHm(shift.startsAt)}–{formatHm(shift.endsAt)}
                      {spansNextDay(shift.startsAt, shift.endsAt) ? ` ${t("shift.overnight")}` : ""}
                      {shift.workAreaId ? ` · ${names.get(shift.workAreaId) ?? ""}` : ""}
                    </button>
                  ))}
                </div>
              )}
            </section>

            {employee.openFollowUps.length ? (
              <section>
                <h2 className="section-label">{t("agent.followUps")}</h2>
                <div className="list">
                  {employee.openFollowUps.map((item) => (
                    <button key={item.id} type="button" className="card" style={{ textAlign: "left" }} onClick={() => openSheet({ kind: "followup", followUp: item, employeeId: employee.id })}>
                      <strong>{item.title}</strong>
                      <span className="muted" style={{ display: "block" }}>{formatDay(item.remindAt)}{item.caseId ? ` · #${item.caseId}` : ""}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            <button type="button" className="btn secondary" onClick={() => navigate({ name: "notes", employeeId: employee.id })}>{t("agent.notes")}</button>
          </div>
        );
      }}
    </LoadGate>
  );
}

export function PresetsScreen() {
  const { back, openSheet, epoch } = useApp();
  const load = useLoad(() => api.templates(), [epoch]);
  return (
    <div className="pad">
      <header className="header header-stack" style={{ margin: "0 -16px" }}>
        <button type="button" className="icon-btn" aria-label={t("common.back")} onClick={back}><Icon name="back" /></button>
        <h1 className="nav-title grow">{t("presets.title")}</h1>
        <button type="button" className="icon-btn" aria-label={t("presets.add")} onClick={() => openSheet({ kind: "template" })}><Icon name="plus" /></button>
      </header>
      <LoadGate load={load}>
        {(templates) => templates.length === 0 ? (
          <EmptyState icon={<Icon name="calendar" />} title={t("presets.empty.title")} action={<button type="button" className="btn primary" onClick={() => openSheet({ kind: "template" })}>{t("presets.add")}</button>} />
        ) : (
          <div className="list">
            {templates.map((tpl) => (
              <button key={tpl.id} type="button" className="preset" onClick={() => openSheet({ kind: "template", template: tpl })}>
                <strong>{tpl.name}</strong>
                <span className="muted">{tpl.startTime.slice(0, 5)}–{tpl.endTime.slice(0, 5)}{tpl.overnight ? ` ${t("shift.overnight")}` : ""}</span>
              </button>
            ))}
          </div>
        )}
      </LoadGate>
    </div>
  );
}
