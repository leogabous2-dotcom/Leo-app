import { useEffect, useState, type FormEvent } from "react";
import { api, errorText } from "../api/client";
import type { Absence, BreakKind, BreakSlot, Employee, Incident, Shift, WorkArea } from "../api/types";
import { useApp } from "../app/context";
import { Icon } from "../components/Icons";
import { EmptyState, FieldError, Segmented } from "../components/Ui";
import {
  absenceExplainsUnderstaffing, breakChip, breaksOn, coverageCandidates, detectBreakDips, formatBreakDip,
} from "../lib/breaks";
import { copyText } from "../lib/clipboard";
import {
  activeIncidents, areaNames, formatDuration, formatElapsed, incidentDurationMs, incidentTeamUpdate,
  resolvedIncidents, resolvedWithinDays,
} from "../lib/incidents";
import {
  collectLanguages, languageLevelOf, materializedSkillLevels, nextSkillLevel, shortName, skillGlyph, skillLevelLabel, skillLevelOf,
  withLanguageLevel, withSkillLevel,
} from "../lib/skills";
import { initials } from "../lib/text";
import { addDays, formatDay, formatHm, localDate, stockholmDateTime, stockholmToday } from "../lib/time";
import { t } from "../strings";
import { absenceLabel } from "./forms";

export function IncidentBanner({ incidents, areas }: { incidents: Incident[]; areas: WorkArea[] }) {
  const { navigate, openSheet, bump, toast } = useApp();
  const active = activeIncidents(incidents);
  if (!active.length) return null;
  const shown = active.slice(0, 2);
  const extra = active.length - shown.length;

  async function copyUpdate(incident: Incident) {
    try {
      await copyText(incidentTeamUpdate(incident, areas));
      toast(t("incident.copied"));
    } catch (err) {
      toast(errorText(err, t("today.copyFailed")));
    }
  }

  async function resolve(incident: Incident) {
    try {
      await api.patchIncident(incident.id, { resolvedAt: new Date().toISOString() });
      bump();
      toast(t("incident.resolved"), async () => {
        await api.patchIncident(incident.id, { resolvedAt: null });
        bump();
      });
    } catch (err) {
      toast(errorText(err));
    }
  }

  return (
    <div className="incident-stack">
      {shown.map((incident) => {
        const names = areaNames(incident.workAreaIds, areas);
        return (
          <article key={incident.id} className="incident-banner" role="status">
            <button
              type="button"
              className="incident-open"
              onClick={() => navigate({ name: "followups", view: "incidents", incidentId: incident.id })}
            >
              <span className="incident-title">
                <Icon name="warn" size={20} />
                <strong>{t("incident.bannerTitle", { title: incident.title })}</strong>
              </span>
              <span className="muted">
                {t("incident.meta", { time: formatHm(incident.startedAt), elapsed: formatElapsed(incident.startedAt) })}
              </span>
              <span className="pill-row">
                {names.map((name) => <span key={name} className="badge">{name}</span>)}
                {incident.ticketId ? <span className="badge">{t("incident.ticket", { id: incident.ticketId })}</span> : null}
              </span>
              {incident.workaround.trim() ? <span>{t("incident.workaround", { text: incident.workaround.trim() })}</span> : null}
            </button>
            <div className="row wrap">
              <button type="button" className="btn secondary inline" onClick={() => void copyUpdate(incident)}>{t("incident.copy")}</button>
              <button type="button" className="btn secondary inline" onClick={() => void resolve(incident)}>{t("incident.resolve")}</button>
              <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "incident", incident })}>{t("common.edit")}</button>
            </div>
          </article>
        );
      })}
      {extra > 0 ? (
        <button type="button" className="btn ghost" onClick={() => navigate({ name: "followups", view: "incidents" })}>
          {t("incident.more", { n: extra })}
        </button>
      ) : null}
    </div>
  );
}

export function IncidentLog({ incidents, areas, focusId }: { incidents: Incident[]; areas: WorkArea[]; focusId?: string }) {
  const { openSheet, bump, toast } = useApp();
  const [showOlder, setShowOlder] = useState(false);
  const today = stockholmToday();
  const active = activeIncidents(incidents);
  const closed = resolvedIncidents(incidents);
  const recent = closed.filter((row) => resolvedWithinDays(row, today, 30));
  const older = closed.filter((row) => !resolvedWithinDays(row, today, 30));
  const visibleClosed = showOlder ? closed : recent;

  async function copyUpdate(incident: Incident) {
    try {
      await copyText(incidentTeamUpdate(incident, areas));
      toast(t("incident.copied"));
    } catch (err) {
      toast(errorText(err, t("today.copyFailed")));
    }
  }

  async function toggleResolved(incident: Incident) {
    try {
      if (incident.resolvedAt) await api.patchIncident(incident.id, { resolvedAt: null });
      else {
        await api.patchIncident(incident.id, { resolvedAt: new Date().toISOString() });
        toast(t("incident.resolved"), async () => {
          await api.patchIncident(incident.id, { resolvedAt: null });
          bump();
        });
      }
      bump();
    } catch (err) {
      toast(errorText(err));
    }
  }

  async function remove(incident: Incident) {
    try {
      await api.deleteIncident(incident.id);
      bump();
      toast(t("incident.delete"), async () => {
        await api.createIncident({
          title: incident.title,
          startedAt: incident.startedAt,
          resolvedAt: incident.resolvedAt,
          workAreaIds: incident.workAreaIds,
          workaround: incident.workaround,
          ticketId: incident.ticketId,
        });
        bump();
      });
    } catch (err) {
      toast(errorText(err));
    }
  }

  function row(incident: Incident) {
    const names = areaNames(incident.workAreaIds, areas);
    const focused = focusId === incident.id;
    return (
      <article key={incident.id} className={focused ? "card incident-row focus" : "card incident-row"}>
        <div className="spread">
          <strong>{incident.title}</strong>
          {incident.ticketId ? <span className="badge">{t("incident.ticket", { id: incident.ticketId })}</span> : null}
        </div>
        <p className="muted" style={{ margin: 0 }}>
          {incident.resolvedAt
            ? t("incident.resolvedAt", { time: formatHm(incident.resolvedAt), duration: formatDuration(incidentDurationMs(incident)) })
            : t("incident.meta", { time: formatHm(incident.startedAt), elapsed: formatElapsed(incident.startedAt) })}
        </p>
        <div className="pill-row">
          {names.map((name) => <span key={name} className="badge">{name}</span>)}
        </div>
        {incident.workaround.trim() ? <p style={{ margin: 0 }}>{t("incident.workaround", { text: incident.workaround.trim() })}</p> : null}
        <div className="row wrap">
          <button type="button" className="btn secondary inline" onClick={() => void copyUpdate(incident)}>{t("incident.copy")}</button>
          <button type="button" className="btn secondary inline" onClick={() => void toggleResolved(incident)}>
            {incident.resolvedAt ? t("incident.reopen") : t("incident.resolve")}
          </button>
          <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "incident", incident })}>{t("common.edit")}</button>
          <button type="button" className="btn ghost inline" onClick={() => void remove(incident)}>{t("common.delete")}</button>
        </div>
      </article>
    );
  }

  return (
    <div className="stack">
      <button type="button" className="btn primary" onClick={() => openSheet({ kind: "incident" })}>{t("incident.log")}</button>
      {incidents.length === 0 ? (
        <EmptyState icon={<Icon name="warn" />} title={t("incident.empty.title")} body={t("incident.empty.body")} />
      ) : (
        <>
          <h2 className="section-label">{t("incident.active", { n: active.length })}</h2>
          {active.length ? <div className="list">{active.map(row)}</div> : <p className="muted">{t("incident.empty.title")}</p>}
          <h2 className="section-label">{t("incident.closed")}</h2>
          {visibleClosed.length ? <div className="list">{visibleClosed.map(row)}</div> : <p className="muted">{t("incident.empty.title")}</p>}
          {older.length && !showOlder ? (
            <button type="button" className="btn ghost" onClick={() => setShowOlder(true)}>{t("incident.showOlder")}</button>
          ) : null}
        </>
      )}
    </div>
  );
}

export function IncidentForm({ incident, onDone }: { incident?: Incident; onDone: () => void }) {
  const { bump } = useApp();
  const [areas, setAreas] = useState<WorkArea[]>([]);
  const [title, setTitle] = useState(incident?.title ?? "");
  const start = incident ? new Date(incident.startedAt) : new Date();
  const [date, setDate] = useState(localDate(start));
  const [time, setTime] = useState(formatHm(start));
  const [areaIds, setAreaIds] = useState<string[]>(incident?.workAreaIds ?? []);
  const [workaround, setWorkaround] = useState(incident?.workaround ?? "");
  const [ticketId, setTicketId] = useState(incident?.ticketId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void api.workAreas().then(setAreas);
  }, []);

  function toggleArea(id: string) {
    setAreaIds((curr) => curr.includes(id) ? curr.filter((item) => item !== id) : [...curr, id]);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) { setError(t("validation.titleRequired")); return; }
    setSaving(true);
    const body = {
      title: title.trim(),
      startedAt: stockholmDateTime(date, time).toISOString(),
      workAreaIds: areaIds,
      workaround,
      ticketId: ticketId.trim() || null,
    };
    try {
      if (incident) await api.patchIncident(incident.id, body);
      else await api.createIncident(body);
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <label className="block">
        {t("incident.field.title")}
        <input className="field" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} required />
      </label>
      <div className="row">
        <label className="block grow">
          {t("incident.field.start")}
          <input className="field" lang="sv-SE" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="block grow">
          {t("incident.field.start")}
          <input className="field" lang="sv-SE" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
      </div>
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("incident.field.areas")}</p>
        <div className="wrap">
          {areas.filter((area) => !area.archived).map((area) => (
            <button key={area.id} type="button" className="chip" aria-pressed={areaIds.includes(area.id)} onClick={() => toggleArea(area.id)}>{area.name}</button>
          ))}
        </div>
      </div>
      <label className="block">
        {t("incident.field.workaround")}
        <input className="field" value={workaround} onChange={(e) => setWorkaround(e.target.value)} />
      </label>
      <label className="block">
        {t("incident.field.ticket")} <span className="muted">({t("common.optional")})</span>
        <input className="field" value={ticketId} onChange={(e) => setTicketId(e.target.value)} />
      </label>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{t("common.save")}</button>
    </form>
  );
}

export function StaffingCard({
  date, areas, employees, shifts, absences, breaks,
}: {
  date: string;
  areas: { area: WorkArea; people: { employee: Employee; absent: boolean; late: boolean }[]; assignedCount: number; understaffed: boolean }[];
  employees: Employee[];
  shifts: Shift[];
  absences: Absence[];
  breaks: BreakSlot[];
}) {
  const { navigate, openSheet } = useApp();
  const people = new Map(employees.map((employee) => [employee.id, employee]));
  const dips = detectBreakDips({ date, areas: areas.map((row) => row.area).filter((area) => area.id), shifts, absences, breaks, employees });
  const shown = dips.slice(0, 3);
  const extra = dips.length - shown.length;

  return (
    <section>
      <div className="spread">
        <h2 className="section-label" style={{ margin: 0 }}>{t("today.areas")}</h2>
        <div className="row">
          <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "breaks", date })}>{t("today.breaks")}</button>
          <button type="button" className="btn ghost inline" onClick={() => navigate({ name: "team", view: "week", monday: date })}>{t("today.weekLink")}</button>
        </div>
      </div>
      <div className="banner in" role="status">
        <strong>{t("today.absence")}</strong>
        {absences.length === 0 ? <span className="muted">{t("today.absenceNone")}</span> : (
          <div className="pill-row">
            {absences.map((absence) => (
              <span key={absence.id} className="badge">{people.get(absence.employeeId)?.name ?? "Agent"} · {absenceLabel(absence.kind)}</span>
            ))}
          </div>
        )}
      </div>
      <div className="list" style={{ marginTop: 8 }}>
        {areas.length === 0 ? <p className="muted">{t("today.areasEmpty")}</p> : areas.map((row) => {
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
              {row.understaffed && row.area.id ? (
                <button type="button" className="btn secondary cover-btn" onClick={() => openSheet({ kind: "coverage", areaId: row.area.id, date })}>
                  {t("today.findCover")}
                </button>
              ) : null}
            </article>
          );
        })}
      </div>
      {shown.length ? (
        <div className="list" style={{ marginTop: 8 }}>
          {shown.map((dip) => (
            <p key={`${dip.workAreaId}-${dip.startsAt}`} className="dip-alert" role="status">{formatBreakDip(dip)}</p>
          ))}
          {extra > 0 ? <p className="muted">{t("breaks.more", { n: extra })}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

export function BreaksSheet({ date, onClose }: { date: string; onClose: () => void }) {
  const { openSheet, bump, toast } = useApp();
  const [data, setData] = useState<{
    employees: Employee[];
    areas: WorkArea[];
    shifts: Shift[];
    absences: Absence[];
    breaks: BreakSlot[];
  } | null>(null);

  useEffect(() => {
    Promise.all([
      api.employees({ active: "true" }),
      api.workAreas(),
      api.shifts({ from: addDays(date, -1), to: addDays(date, 2) }),
      api.absences(),
      api.breaks({ date }),
    ]).then(([employees, areas, shifts, absences, breaks]) => setData({ employees, areas, shifts, absences, breaks }))
      .catch((err) => toast(errorText(err, t("state.loadError"))));
  }, [date, toast]);

  if (!data) return <p className="muted">{t("today.title")}</p>;
  const working = data.employees.filter((employee) => data.shifts.some((shift) => shift.employeeId === employee.id && localDate(new Date(shift.startsAt)) <= date && localDate(new Date(shift.endsAt)) >= date));
  const dips = detectBreakDips({ date, areas: data.areas, shifts: data.shifts, absences: data.absences, breaks: data.breaks, employees: data.employees });
  const areaName = new Map(data.areas.map((area) => [area.id, area.name]));

  return (
    <div className="stack">
      {working.length === 0 && data.breaks.length === 0 ? (
        <EmptyState icon={<Icon name="calendar" />} title={t("breaks.empty.title")} body={t("breaks.empty.body")} />
      ) : working.map((employee) => {
        const slots = breaksOn(data.breaks, date).filter((row) => row.employeeId === employee.id);
        const shift = data.shifts.find((row) => row.employeeId === employee.id);
        return (
          <article key={employee.id} className="card">
            <div className="row">
              <span className="avatar">{initials(employee.name)}</span>
              <strong className="grow">{employee.name}</strong>
              {shift?.workAreaId ? <span className="badge">{areaName.get(shift.workAreaId)}</span> : null}
            </div>
            <div className="wrap" style={{ marginTop: 8 }}>
              {slots.length === 0 ? <span className="muted">{t("breaks.none")}</span> : slots.map((slot) => (
                <button key={slot.id} type="button" className="chip" onClick={() => openSheet({ kind: "break", date, slot, employeeId: employee.id })}>
                  {breakChip(slot)}
                </button>
              ))}
            </div>
          </article>
        );
      })}
      <button type="button" className="btn primary" onClick={() => openSheet({ kind: "break", date })}>{t("breaks.add")}</button>
      <h2 className="section-label">{t("breaks.duringDay")}</h2>
      {dips.length === 0 ? <p className="muted">{t("breaks.clean")}</p> : dips.map((dip) => (
        <p key={`${dip.workAreaId}-${dip.startsAt}`} className="dip-alert" role="status">{formatBreakDip(dip)}</p>
      ))}
      <button type="button" className="btn secondary" onClick={() => { bump(); onClose(); }}>{t("common.close")}</button>
    </div>
  );
}

export function BreakForm({ date, slot, employeeId, onDone }: { date: string; slot?: BreakSlot; employeeId?: string; onDone: () => void }) {
  const { bump } = useApp();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [areas, setAreas] = useState<WorkArea[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [agent, setAgent] = useState(slot?.employeeId ?? employeeId ?? "");
  const [kind, setKind] = useState<BreakKind>(slot?.kind ?? "break");
  const [start, setStart] = useState(slot?.startsAt ?? "10:00");
  const [end, setEnd] = useState(slot?.endsAt ?? "10:15");
  const [area, setArea] = useState(slot?.workAreaId ?? "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.employees({ active: "true" }), api.workAreas(), api.shifts({ from: date, to: addDays(date, 1) })]).then(([emps, nextAreas, nextShifts]) => {
      setEmployees(emps);
      setAreas(nextAreas);
      setShifts(nextShifts);
      const id = slot?.employeeId ?? employeeId ?? emps[0]?.id;
      const shift = nextShifts.find((row) => row.employeeId === id);
      if (!slot?.workAreaId && shift?.workAreaId) setArea(shift.workAreaId);
    });
  }, [date, employeeId, slot]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!agent) { setError(t("validation.employeeRequired")); return; }
    try {
      const body = { employeeId: agent, date, kind, startsAt: start, endsAt: end, workAreaId: area || null };
      if (slot) await api.patchBreak(slot.id, body);
      else await api.createBreak(body);
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function remove() {
    if (!slot) return;
    try {
      await api.deleteBreak(slot.id);
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <label className="block">
        {t("breaks.employee")}
        <select className="select" value={agent} onChange={(e) => {
          setAgent(e.target.value);
          const shift = shifts.find((row) => row.employeeId === e.target.value);
          if (shift?.workAreaId) setArea(shift.workAreaId);
        }}>
          <option value="">{t("follow.noAgent")}</option>
          {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
        </select>
      </label>
      <Segmented
        label={t("breaks.kind")}
        value={kind}
        onChange={(next) => {
          setKind(next);
          if (!slot) {
            setStart(next === "lunch" ? "12:00" : "10:00");
            setEnd(next === "lunch" ? "12:30" : "10:15");
          }
        }}
        options={[{ value: "break", label: t("breaks.kind.break") }, { value: "lunch", label: t("breaks.kind.lunch") }]}
      />
      <label className="block">
        {t("breaks.start")}
        <input className="field" lang="sv-SE" type="time" value={start} onChange={(e) => setStart(e.target.value)} />
      </label>
      <label className="block">
        {t("breaks.end")}
        <input className="field" lang="sv-SE" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
      </label>
      <label className="block">
        {t("breaks.area")}
        <select className="select" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="">{t("follow.noArea")}</option>
          {areas.filter((item) => !item.archived).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit">{t("common.save")}</button>
      {slot ? <button className="btn danger" type="button" onClick={() => void remove()}>{t("breaks.delete")}</button> : null}
    </form>
  );
}

export function CoverageSheet({ areaId, date }: { areaId?: string; date: string }) {
  const { navigate, closeSheet } = useApp();
  const [picked, setPicked] = useState(areaId ?? "");
  const [showOff, setShowOff] = useState(false);
  const [data, setData] = useState<{
    employees: Employee[];
    areas: WorkArea[];
    shifts: Shift[];
    absences: Absence[];
  } | null>(null);

  useEffect(() => {
    Promise.all([
      api.employees({ active: "true" }),
      api.workAreas(),
      api.shifts({ from: addDays(date, -1), to: addDays(date, 2) }),
      api.absences(),
    ]).then(([employees, areas, shifts, absences]) => {
      setData({ employees, areas, shifts, absences });
      setPicked((current) => current || areaId || areas[0]?.id || "");
    });
  }, [date, areaId]);

  if (!data) return <p className="muted">{t("today.title")}</p>;
  const area = data.areas.find((row) => row.id === picked);
  const coverage = area ? coverageCandidates({ areaId: area.id, date, employees: data.employees, shifts: data.shifts, absences: data.absences, areas: data.areas }) : null;
  const assigned = area ? data.shifts.filter((shift) => shift.workAreaId === area.id).length : 0;
  const explained = area ? absenceExplainsUnderstaffing({ areaId: area.id, date, employees: data.employees, shifts: data.shifts, absences: data.absences }) : null;

  return (
    <div className="stack">
      {area ? <h2 className="sheet-title">{t("cover.title", { area: area.name })}</h2> : null}
      {!areaId ? (
        <label className="block">
          {t("cover.pickArea")}
          <select className="select" value={picked} onChange={(e) => setPicked(e.target.value)}>
            {data.areas.filter((row) => !row.archived).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
      ) : null}
      {area && explained ? (
        <p className="muted">{t("cover.subtitle", { n: assigned, min: area.minStaff, name: explained.name, kind: absenceLabel(explained.kind) })}</p>
      ) : area ? <p className="muted">{t("today.coverage", { n: assigned, min: area.minStaff })}</p> : null}
      <h2 className="section-label">{t("cover.available")}</h2>
      {!coverage || coverage.availableToday.length === 0 ? (
        <p className="muted">{t("cover.empty", { area: area?.name ?? "" })}</p>
      ) : coverage.availableToday.map((row) => (
        <button key={row.employee.id} type="button" className="person" onClick={() => { closeSheet(); navigate({ name: "employee", id: row.employee.id }); }}>
          <span className="avatar">{initials(row.employee.name)}</span>
          <span>
            <strong>{row.employee.name}</strong>
            <span className="muted" style={{ display: "block" }}>{skillLevelLabel(row.level)}</span>
            {row.currentAreaName ? <span className="muted" style={{ display: "block" }}>{t("cover.nowOn", { area: row.currentAreaName })}</span> : null}
          </span>
        </button>
      ))}
      <button type="button" className="btn ghost" onClick={() => setShowOff((v) => !v)}>{t("cover.offToday")}</button>
      {showOff ? (
        coverage?.certifiedOffToday.length ? coverage.certifiedOffToday.map((row) => (
          <button key={row.employee.id} type="button" className="person" onClick={() => { closeSheet(); navigate({ name: "employee", id: row.employee.id }); }}>
            <span className="avatar">{initials(row.employee.name)}</span>
            <span>
              <strong>{row.employee.name}</strong>
              <span className="muted" style={{ display: "block" }}>{skillLevelLabel(row.level)}</span>
            </span>
          </button>
        )) : <p className="muted">{t("cover.empty", { area: area?.name ?? "" })}</p>
      ) : null}
    </div>
  );
}

export function SkillMatrix({ employees, areas }: { employees: Employee[]; areas: WorkArea[] }) {
  const { navigate, bump, toast, openSheet } = useApp();
  const [areaFilter, setAreaFilter] = useState("");
  const [certifiedOnly, setCertifiedOnly] = useState(false);
  const visibleAreas = areas.filter((area) => !area.archived && (!areaFilter || area.id === areaFilter));
  const languages = collectLanguages(employees);
  const rows = employees.filter((employee) => employee.active);

  async function cycleArea(employee: Employee, area: WorkArea) {
    const next = nextSkillLevel(skillLevelOf(employee, area.id));
    try {
      await api.patchEmployee(employee.id, { skillLevels: withSkillLevel(materializedSkillLevels(employee), area.id, next) });
      bump();
      toast(`${employee.name}, ${area.name}: ${skillLevelLabel(next)}`);
    } catch (err) {
      toast(errorText(err));
    }
  }

  async function cycleLanguage(employee: Employee, language: string) {
    const next = nextSkillLevel(languageLevelOf(employee, language));
    try {
      await api.patchEmployee(employee.id, { languageLevels: withLanguageLevel(employee.languageLevels, language, next) });
      bump();
      toast(`${employee.name}, ${language}: ${skillLevelLabel(next)}`);
    } catch (err) {
      toast(errorText(err));
    }
  }

  return (
    <div className="stack">
      <div className="spread">
        <div className="wrap">
          <button type="button" className="chip" aria-pressed={areaFilter === ""} onClick={() => setAreaFilter("")}>{t("skills.allAreas")}</button>
          {areas.filter((area) => !area.archived).map((area) => (
            <button key={area.id} type="button" className="chip" aria-pressed={areaFilter === area.id} onClick={() => setAreaFilter(area.id)}>{area.name}</button>
          ))}
        </div>
        <button type="button" className="btn secondary inline" onClick={() => openSheet({ kind: "coverage", date: stockholmToday() })}>{t("skills.coverage")}</button>
      </div>
      <button type="button" className="chip" aria-pressed={certifiedOnly} onClick={() => setCertifiedOnly((v) => !v)}>{t("skills.certifiedOnly")}</button>
      <p className="muted">{t("skills.legend")}</p>
      <div className="matrix-wrap">
        <table className="matrix">
          <thead>
            <tr>
              <th className="matrix-agent">{t("team.segment.agents")}</th>
              {visibleAreas.map((area) => <th key={area.id}>{area.name}</th>)}
              {languages.map((language) => <th key={language}>{language}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((employee) => (
              <tr key={employee.id}>
                <th className="matrix-agent">
                  <button type="button" className="matrix-person" onClick={() => navigate({ name: "employee", id: employee.id })}>
                    <span className="avatar">{initials(employee.name)}</span>
                    <span>{shortName(employee.name)}</span>
                  </button>
                </th>
                {visibleAreas.map((area) => {
                  const level = skillLevelOf(employee, area.id);
                  if (certifiedOnly && level !== "certified") {
                    return <td key={area.id}><span className="matrix-cell muted">—</span></td>;
                  }
                  return (
                    <td key={area.id}>
                      <button
                        type="button"
                        className="matrix-cell"
                        aria-label={t("skills.cell", { agent: employee.name, area: area.name, level: skillLevelLabel(level) })}
                        onClick={() => void cycleArea(employee, area)}
                      >
                        {skillGlyph(level)}
                      </button>
                    </td>
                  );
                })}
                {languages.map((language) => {
                  const level = languageLevelOf(employee, language);
                  if (certifiedOnly && level !== "certified") {
                    return <td key={language}><span className="matrix-cell muted">—</span></td>;
                  }
                  return (
                    <td key={language}>
                      <button
                        type="button"
                        className="matrix-cell"
                        aria-label={t("skills.cell", { agent: employee.name, area: language, level: skillLevelLabel(level) })}
                        onClick={() => void cycleLanguage(employee, language)}
                      >
                        {skillGlyph(level)}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function EmployeeSkills({ employee, areas }: { employee: Employee; areas: WorkArea[] }) {
  const { bump, toast } = useApp();
  const [language, setLanguage] = useState("");
  const languages = collectLanguages([employee]);

  async function setArea(area: WorkArea, level: "certified" | "training" | "") {
    try {
      await api.patchEmployee(employee.id, { skillLevels: withSkillLevel(materializedSkillLevels(employee), area.id, level || null) });
      bump();
    } catch (err) {
      toast(errorText(err));
    }
  }

  async function setLang(name: string, level: "certified" | "training" | "") {
    try {
      await api.patchEmployee(employee.id, { languageLevels: withLanguageLevel(employee.languageLevels, name, level || null) });
      bump();
    } catch (err) {
      toast(errorText(err));
    }
  }

  return (
    <>
      <section>
        <h2 className="section-label">{t("skills.byArea")}</h2>
        <div className="list">
          {areas.filter((area) => !area.archived).map((area) => (
            <label key={area.id} className="spread card">
              <span>{area.name}</span>
              <select className="select" value={skillLevelOf(employee, area.id) ?? ""} onChange={(e) => void setArea(area, e.target.value as "certified" | "training" | "")}>
                <option value="">{t("skills.level.none")}</option>
                <option value="training">{t("skills.level.training")}</option>
                <option value="certified">{t("skills.level.certified")}</option>
              </select>
            </label>
          ))}
        </div>
      </section>
      <section>
        <h2 className="section-label">{t("skills.languages")}</h2>
        <div className="list">
          {languages.map((name) => (
            <label key={name} className="spread card">
              <span>{name}</span>
              <select className="select" value={languageLevelOf(employee, name) ?? ""} onChange={(e) => void setLang(name, e.target.value as "certified" | "training" | "")}>
                <option value="">{t("skills.level.none")}</option>
                <option value="training">{t("skills.level.training")}</option>
                <option value="certified">{t("skills.level.certified")}</option>
              </select>
            </label>
          ))}
        </div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (language.trim()) { void setLang(language, "certified"); setLanguage(""); } }}>
          <input className="field grow" value={language} onChange={(e) => setLanguage(e.target.value)} placeholder={t("skills.languageName")} aria-label={t("skills.addLanguage")} />
          <button type="submit" className="btn secondary inline">{t("skills.addLanguage")}</button>
        </form>
      </section>
    </>
  );
}
