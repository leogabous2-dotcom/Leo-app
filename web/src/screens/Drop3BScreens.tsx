import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api, errorText } from "../api/client";
import type { ContactTrend, EscalationContact, QuickCapture, TeamPulse, TeamPulseMood, WorkArea } from "../api/types";
import { useApp } from "../app/context";
import { Icon } from "../components/Icons";
import { EmptyState, FieldError, SearchField } from "../components/Ui";
import { copyText } from "../lib/clipboard";
import {
  activeTrends, countFor, formatWeekDelta, weekOverWeekDelta,
} from "../lib/contactTrends";
import {
  contactAreas, contactCopyText, looksLikePhone, sortContacts, telHref,
} from "../lib/escalationContacts";
import { inboxCaptures } from "../lib/quickCaptures";
import { pulseMoodLabel, TEAM_PULSE_MOODS } from "../lib/teamPulse";
import { addDays, formatHm, formatWeekRange, isoWeek, mondayOf, stockholmToday } from "../lib/time";
import { compileWeeklyReport } from "../lib/weeklyReport";
import { t } from "../strings";

export function QuickCaptureBar({ inboxCount }: { inboxCount: number }) {
  const { bump, toast, openSheet } = useApp();
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    const value = text.trim();
    if (!value || saving) return;
    setSaving(true);
    try {
      await api.createQuickCapture(value);
      setText("");
      bump();
      toast(t("capture.saved"));
    } catch (err) {
      toast(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="capture-bar">
      <form
        className="capture-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          className="field capture-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("capture.placeholder")}
          aria-label={t("capture.placeholder")}
          autoComplete="off"
          enterKeyHint="done"
        />
        <button type="submit" className="icon-btn capture-send" aria-label={t("capture.send")} disabled={saving || !text.trim()}>
          <Icon name="send" />
        </button>
      </form>
      {inboxCount > 0 ? (
        <button type="button" className="chip capture-inbox" onClick={() => openSheet({ kind: "inbox" })}>
          {t("capture.inbox", { n: inboxCount })}
        </button>
      ) : null}
    </div>
  );
}

export function InboxSheet({ onClose }: { onClose: () => void }) {
  const { bump, toast, openSheet } = useApp();
  const [rows, setRows] = useState<QuickCapture[] | null>(null);

  useEffect(() => {
    api.quickCaptures().then((list) => setRows(inboxCaptures(list))).catch((err) => toast(errorText(err, t("state.loadError"))));
  }, [toast]);

  function convert(row: QuickCapture, kind: "followup" | "task" | "note") {
    onClose();
    if (kind === "followup") openSheet({ kind: "followup", title: row.text, captureId: row.id });
    else if (kind === "task") openSheet({ kind: "task", title: row.text, captureId: row.id });
    else openSheet({ kind: "quick", tab: "note", body: row.text, captureId: row.id });
  }

  async function dismiss(row: QuickCapture) {
    try {
      await api.dismissQuickCapture(row.id);
      bump();
      onClose();
      toast(t("capture.dismissed"), async () => {
        await api.restoreQuickCapture(row.id);
        bump();
      });
    } catch (err) {
      toast(errorText(err));
    }
  }

  if (!rows) return <p className="muted">{t("common.save")}</p>;
  if (rows.length === 0) return <p className="muted">{t("capture.empty")}</p>;

  return (
    <div className="stack">
      {rows.map((row) => (
        <article key={row.id} className="card capture-item">
          <strong>{row.text}</strong>
          <span className="muted">{t("capture.at", { time: formatHm(row.createdAt) })}</span>
          <div className="wrap">
            <button type="button" className="chip" onClick={() => convert(row, "followup")}>{t("capture.toFollowUp")}</button>
            <button type="button" className="chip" onClick={() => convert(row, "task")}>{t("capture.toTask")}</button>
            <button type="button" className="chip" onClick={() => convert(row, "note")}>{t("capture.toNote")}</button>
            <button type="button" className="chip" onClick={() => void dismiss(row)}>{t("capture.dismiss")}</button>
          </div>
        </article>
      ))}
    </div>
  );
}

export function TeamPulseCard({ date, pulse }: { date: string; pulse: TeamPulse | null }) {
  const { bump, toast, openSheet } = useApp();
  const [note, setNote] = useState(pulse?.note ?? "");

  useEffect(() => {
    setNote(pulse?.note ?? "");
  }, [pulse?.id, pulse?.note]);

  async function choose(mood: TeamPulseMood) {
    try {
      if (pulse?.mood === mood) await api.upsertTeamPulse(date, null);
      else await api.upsertTeamPulse(date, mood, note || pulse?.note || null);
      bump();
    } catch (err) {
      toast(errorText(err));
    }
  }

  async function saveNote() {
    if (!pulse) return;
    try {
      await api.upsertTeamPulse(date, pulse.mood, note);
      bump();
    } catch (err) {
      toast(errorText(err));
    }
  }

  return (
    <section className="card pulse-card">
      <div className="spread">
        <strong>{t("pulse.title")}</strong>
        <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "weeklyReport", monday: mondayOf(date) })}>
          {t("pulse.report")}
        </button>
      </div>
      <div className="wrap">
        {TEAM_PULSE_MOODS.map((mood) => (
          <button
            key={mood}
            type="button"
            className="chip pulse-chip"
            aria-pressed={pulse?.mood === mood}
            onClick={() => void choose(mood)}
          >
            {pulseMoodLabel(mood)}
          </button>
        ))}
      </div>
      {pulse ? (
        <input
          className="field"
          value={note}
          placeholder={t("pulse.note")}
          aria-label={t("pulse.note")}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => void saveNote()}
        />
      ) : null}
    </section>
  );
}

export function WeeklyReportSheet({ monday: initialMonday }: { monday?: string }) {
  const { toast } = useApp();
  const [monday, setMonday] = useState(initialMonday ?? mondayOf(stockholmToday()));
  const [text, setText] = useState("");

  useEffect(() => {
    let cancel = false;
    Promise.all([
      api.absences(),
      api.followUps(),
      api.employees(),
      api.kpiEntries(),
      api.incidents(),
      api.contactTrends(),
      api.contactTrendCounts(),
      api.teamPulses(),
    ]).then(async ([absences, followUps, employees, kpiEntries, incidents, contactTrends, contactTrendCounts, teamPulses]) => {
      const details = await Promise.all(employees.map((employee) => api.employee(employee.id).catch(() => null)));
      const coaching = details.flatMap((row) => row?.coaching ?? []);
      if (cancel) return;
      setText(compileWeeklyReport({
        monday, absences, followUps, employees, coaching, kpiEntries, incidents, contactTrends, contactTrendCounts, teamPulses,
      }));
    }).catch((err) => { if (!cancel) toast(errorText(err, t("state.loadError"))); });
    return () => { cancel = true; };
  }, [monday, toast]);

  async function copy() {
    try {
      await copyText(text);
      toast(t("pulse.copied"));
    } catch (err) {
      toast(errorText(err, t("today.copyFailed")));
    }
  }

  return (
    <div className="stack">
      <div className="week-switch">
        <button type="button" className="icon-btn" aria-label={t("week.previous")} onClick={() => setMonday(addDays(monday, -7))}>‹</button>
        <strong>{t("pulse.week", { w: isoWeek(monday), range: formatWeekRange(monday) })}</strong>
        <button type="button" className="icon-btn" aria-label={t("week.next")} onClick={() => setMonday(addDays(monday, 7))}>›</button>
      </div>
      <pre className="report-preview">{text}</pre>
      <button type="button" className="btn primary" onClick={() => void copy()}>{t("pulse.copy")}</button>
    </div>
  );
}

export function ContactTrendsPanel({
  trends, counts, areas, weekStart, onWeek, focusId,
}: {
  trends: ContactTrend[];
  counts: { trendId: string; weekStart: string; count: number }[];
  areas: WorkArea[];
  weekStart: string;
  onWeek: (monday: string) => void;
  focusId?: string;
}) {
  const { bump, toast, openSheet } = useApp();
  const current = mondayOf(stockholmToday());
  const readOnly = weekStart !== current;
  const visible = activeTrends(trends);
  const ids = new Set(visible.map((row) => row.id));
  const delta = formatWeekDelta(weekOverWeekDelta(counts, weekStart, ids));
  const areaNames = new Map(areas.map((area) => [area.id, area.name]));

  async function bumpCount(trend: ContactTrend, deltaValue: number) {
    if (readOnly) return;
    try {
      await api.bumpContactTrend(trend.id, weekStart, deltaValue);
      bump();
    } catch (err) {
      toast(errorText(err));
    }
  }

  function resetWeek() {
    openSheet({
      kind: "confirm",
      title: t("trends.reset"),
      body: t("trends.resetConfirm"),
      confirm: t("trends.reset"),
      onConfirm: async () => {
        await api.resetContactTrendWeek(weekStart);
        bump();
      },
    });
  }

  return (
    <div className="stack">
      <div className="week-switch">
        <button type="button" className="icon-btn" aria-label={t("week.previous")} onClick={() => onWeek(addDays(weekStart, -7))}>‹</button>
        <strong>{t("pulse.week", { w: isoWeek(weekStart), range: formatWeekRange(weekStart) })}</strong>
        <button type="button" className="icon-btn" aria-label={t("week.next")} onClick={() => onWeek(addDays(weekStart, 7))} disabled={weekStart >= current}>›</button>
      </div>
      {delta ? <p className="muted" style={{ margin: 0 }}>{delta}</p> : null}
      {readOnly ? <p className="muted" style={{ margin: 0 }}>{t("trends.readOnly")}</p> : null}
      <div className="row wrap">
        <button type="button" className="btn secondary inline" onClick={() => openSheet({ kind: "contactTrend" })}>{t("trends.new")}</button>
        <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "manageTrends" })}>{t("trends.manage")}</button>
        {!readOnly ? <button type="button" className="btn ghost inline" onClick={resetWeek}>{t("trends.reset")}</button> : null}
      </div>
      {visible.length === 0 ? (
        <EmptyState
          icon={<Icon name="followups" />}
          title={t("trends.empty.title")}
          body={t("trends.empty.body")}
          action={<button type="button" className="btn primary" onClick={() => openSheet({ kind: "contactTrend" })}>{t("trends.new")}</button>}
        />
      ) : (
        <div className="list">
          {visible.map((trend) => {
            const count = countFor(counts, trend.id, weekStart);
            return (
              <article key={trend.id} className={focusId === trend.id ? "card trend-card focus" : "card trend-card"}>
                <div className="spread">
                  <div>
                    <strong>{trend.label}</strong>
                    {trend.workAreaId ? <span className="badge">{areaNames.get(trend.workAreaId)}</span> : null}
                  </div>
                  <span className="trend-count" aria-live="polite">{count}</span>
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="btn secondary inline trend-step"
                    aria-label={t("trends.removeOne", { label: trend.label })}
                    disabled={readOnly || count <= 0}
                    onClick={() => void bumpCount(trend, -1)}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="btn primary inline trend-step"
                    aria-label={t("trends.addOne", { label: trend.label })}
                    disabled={readOnly}
                    onClick={() => void bumpCount(trend, 1)}
                  >
                    +1
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ContactTrendForm({ trend, onDone }: { trend?: ContactTrend; onDone: () => void }) {
  const { bump } = useApp();
  const [label, setLabel] = useState(trend?.label ?? "");
  const [area, setArea] = useState(trend?.workAreaId ?? "");
  const [areas, setAreas] = useState<WorkArea[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.workAreas().then((rows) => setAreas(rows.filter((item) => !item.archived))).catch(() => {});
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!label.trim()) { setError(t("validation.nameRequired")); return; }
    try {
      if (trend) await api.patchContactTrend(trend.id, { label: label.trim(), workAreaId: area || null });
      else await api.createContactTrend({ label: label.trim(), workAreaId: area || null });
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form className="stack" onSubmit={(e) => void save(e)}>
      <label className="block">
        {t("trends.field.label")}
        <input className="field" autoFocus value={label} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label className="block">
        {t("trends.field.area")}
        <select className="select" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="">{t("follow.noArea")}</option>
          {areas.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit">{t("common.save")}</button>
    </form>
  );
}

export function ManageTrendsSheet() {
  const { bump, toast, openSheet } = useApp();
  const [rows, setRows] = useState<ContactTrend[]>([]);

  useEffect(() => {
    api.contactTrends().then(setRows).catch((err) => toast(errorText(err, t("state.loadError"))));
  }, [toast]);

  async function toggle(row: ContactTrend) {
    try {
      await api.patchContactTrend(row.id, { archived: !row.archived });
      setRows(await api.contactTrends());
      bump();
    } catch (err) {
      toast(errorText(err));
    }
  }

  if (rows.length === 0) return <p className="muted">{t("trends.empty.title")}</p>;
  return (
    <div className="stack">
      {rows.map((row) => (
        <article key={row.id} className="card">
          <div className="spread">
            <strong>{row.label}</strong>
            {row.archived ? <span className="badge">{t("team.archived")}</span> : null}
          </div>
          <div className="row wrap">
            <button type="button" className="btn secondary inline" onClick={() => openSheet({ kind: "contactTrend", trend: row })}>{t("trends.rename")}</button>
            <button type="button" className="btn ghost inline" onClick={() => void toggle(row)}>{row.archived ? t("trends.restore") : t("trends.archive")}</button>
          </div>
        </article>
      ))}
    </div>
  );
}

export function EscalationContactsPanel({ contacts, focusId }: { contacts: EscalationContact[]; focusId?: string }) {
  const { bump, toast, openSheet } = useApp();
  const [query, setQuery] = useState("");
  const [area, setArea] = useState("");
  const areas = useMemo(() => contactAreas(contacts), [contacts]);
  const q = query.trim().toLocaleLowerCase("sv");
  const visible = sortContacts(contacts).filter((row) => {
    if (area && row.area !== area) return false;
    if (!q) return true;
    return `${row.name} ${row.area} ${row.contact} ${row.notes ?? ""}`.toLocaleLowerCase("sv").includes(q);
  });

  async function copy(row: EscalationContact) {
    try {
      await copyText(contactCopyText(row));
      toast(t("replies.copied"));
    } catch (err) {
      toast(errorText(err, t("today.copyFailed")));
    }
  }

  async function remove(row: EscalationContact) {
    try {
      await api.deleteEscalationContact(row.id);
      bump();
      toast(t("contacts.delete"));
    } catch (err) {
      toast(errorText(err));
    }
  }

  return (
    <div className="stack">
      <SearchField label={t("contacts.search")} value={query} onChange={setQuery} />
      <div className="wrap">
        <button type="button" className="chip" aria-pressed={area === ""} onClick={() => setArea("")}>{t("common.all")}</button>
        {areas.map((item) => (
          <button key={item} type="button" className="chip" aria-pressed={area === item} onClick={() => setArea(item)}>{item}</button>
        ))}
      </div>
      <button type="button" className="btn secondary" onClick={() => openSheet({ kind: "escalationContact" })}>{t("contacts.new")}</button>
      {visible.length === 0 ? (
        <EmptyState
          icon={<Icon name="phone" />}
          title={q || area ? t("state.noResults", { query: query || area }) : t("contacts.empty.title")}
          body={q || area ? undefined : t("contacts.empty.body")}
          action={<button type="button" className="btn primary" onClick={() => openSheet({ kind: "escalationContact" })}>{t("contacts.new")}</button>}
        />
      ) : (
        <div className="list">
          {visible.map((row) => (
            <article key={row.id} className={focusId === row.id ? "card contact-card focus" : "card contact-card"}>
              <div className="spread">
                <strong>{row.name}</strong>
                <span className="badge">{row.area}</span>
              </div>
              <p className="contact-line">{row.contact}</p>
              {row.notes ? <p className="muted contact-notes">{row.notes}</p> : null}
              <div className="row wrap">
                {looksLikePhone(row.contact) ? (
                  <a className="btn secondary inline contact-call" href={telHref(row.contact)}>{t("contacts.call")}</a>
                ) : null}
                <button type="button" className="btn secondary inline" onClick={() => void copy(row)}>{t("contacts.copy")}</button>
                <button type="button" className="btn ghost inline" onClick={() => openSheet({ kind: "escalationContact", contact: row })}>{t("common.edit")}</button>
                <button type="button" className="btn danger inline" onClick={() => void remove(row)}>{t("common.delete")}</button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function EscalationContactForm({ contact, onDone }: { contact?: EscalationContact; onDone: () => void }) {
  const { bump } = useApp();
  const [name, setName] = useState(contact?.name ?? "");
  const [area, setArea] = useState(contact?.area ?? "Teknik");
  const [customArea, setCustomArea] = useState(Boolean(contact?.area && !["Teknik", "Faktura", "Logistik", "Akut"].includes(contact.area)));
  const [value, setValue] = useState(contact?.contact ?? "");
  const [notes, setNotes] = useState(contact?.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError(t("validation.nameRequired")); return; }
    if (!value.trim()) { setError("Skriv en kontaktuppgift"); return; }
    try {
      const body = { name: name.trim(), area: area.trim() || "Teknik", contact: value.trim(), notes: notes.trim() };
      if (contact) await api.patchEscalationContact(contact.id, body);
      else await api.createEscalationContact(body);
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form className="stack" onSubmit={(e) => void save(e)}>
      <label className="block">
        {t("contacts.field.name")}
        <input className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="block">
        {t("contacts.field.area")}
        <select
          className="select"
          value={customArea ? "__custom" : area}
          onChange={(e) => {
            if (e.target.value === "__custom") {
              setCustomArea(true);
              setArea("");
            } else {
              setCustomArea(false);
              setArea(e.target.value);
            }
          }}
        >
          {["Teknik", "Faktura", "Logistik", "Akut"].map((item) => <option key={item} value={item}>{item}</option>)}
          <option value="__custom">{t("contacts.customArea")}</option>
        </select>
      </label>
      {customArea ? (
        <label className="block">
          {t("contacts.field.area")}
          <input className="field" value={area} onChange={(e) => setArea(e.target.value)} />
        </label>
      ) : null}
      <label className="block">
        {t("contacts.field.contact")}
        <input className="field" value={value} onChange={(e) => setValue(e.target.value)} />
      </label>
      <label className="block">
        {t("contacts.field.notes")}
        <textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit">{t("common.save")}</button>
    </form>
  );
}
