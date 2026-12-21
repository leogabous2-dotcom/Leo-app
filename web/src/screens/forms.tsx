import { useEffect, useState, type FormEvent } from "react";
import { api, errorText, isLocalMode } from "../api/client";
import type {
  Absence, AbsenceKind, CoachingKind, Employee, FollowUp, FollowUpRepeat, FollowUpTag, NoteTag, ResponseTemplate, Shift, ShiftTemplate,
  Task, TaskPriority, WorkArea,
} from "../api/types";
import { useApp } from "../app/context";
import { FieldError, Segmented, Switch } from "../components/Ui";
import { addDays, formatHm, hm, localDate, mondayOf, nextFullHour, shiftInterval, stockholmDateTime, stockholmToday } from "../lib/time";
import { t } from "../strings";

const FOLLOW_TAGS: FollowUpTag[] = ["escalation", "callback", "one_on_one", "handover"];
const NOTE_TAGS: NoteTag[] = ["one_on_one", "coaching", "escalation", "handover"];
const REPEATS: FollowUpRepeat[] = ["none", "daily", "weekly", "biweekly", "every4weeks", "monthly"];
const ABSENCE_KINDS: AbsenceKind[] = ["sick", "vab", "vacation", "leave", "other", "late"];
const COACH_KINDS: CoachingKind[] = ["praise", "development", "one_on_one", "coaching"];

function followTagLabel(tag: FollowUpTag): string {
  if (tag === "escalation") return t("follow.tag.escalation");
  if (tag === "callback") return t("follow.tag.callback");
  if (tag === "one_on_one") return t("follow.tag.one_on_one");
  return t("follow.tag.handover");
}

function noteTagLabel(tag: NoteTag): string {
  if (tag === "one_on_one") return t("note.tag.one_on_one");
  if (tag === "coaching") return t("note.tag.coaching");
  if (tag === "escalation") return t("note.tag.escalation");
  return t("note.tag.handover");
}

function repeatLabel(repeat: FollowUpRepeat): string {
  return t(`follow.repeat.${repeat}`);
}

function absenceLabel(kind: AbsenceKind): string {
  if (kind === "sick") return t("absence.sick");
  if (kind === "vab") return t("absence.vab");
  if (kind === "vacation") return t("absence.vacation");
  if (kind === "leave") return t("absence.leave");
  if (kind === "late") return t("absence.late");
  return t("absence.other");
}

function coachLabel(kind: CoachingKind): string {
  if (kind === "praise") return t("coach.praise");
  if (kind === "development") return t("coach.development");
  if (kind === "one_on_one") return t("coach.oneOnOne");
  return t("coach.coaching");
}

function usePeopleAndAreas() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [areas, setAreas] = useState<WorkArea[]>([]);
  useEffect(() => {
    api.employees({ active: "true" }).then(setEmployees).catch(() => {});
    api.workAreas().then((rows) => setAreas(rows.filter((area) => !area.archived))).catch(() => {});
  }, []);
  return { employees, areas };
}

function DueFields({ due, setDue, addTime, setAddTime, time, setTime }: {
  due: string;
  setDue: (v: string) => void;
  addTime: boolean;
  setAddTime: (v: boolean) => void;
  time: string;
  setTime: (v: string) => void;
}) {
  const today = stockholmToday();
  const mode = due === today ? "today" : due === addDays(today, 1) ? "tomorrow" : "pick";
  return (
    <>
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("task.field.due")}</p>
        <div className="wrap">
          <button type="button" className="chip" aria-pressed={mode === "today"} onClick={() => setDue(today)}>{t("task.due.today")}</button>
          <button type="button" className="chip" aria-pressed={mode === "tomorrow"} onClick={() => setDue(addDays(today, 1))}>{t("task.due.tomorrow")}</button>
          <label className="chip" aria-pressed={mode === "pick"}>
            {mode === "pick" ? due : t("task.due.pickDate")}
            <input className="sr-only" lang="sv-SE" type="date" value={due} onChange={(e) => e.target.value && setDue(e.target.value)} />
          </label>
        </div>
      </div>
      <Switch checked={addTime} onChange={setAddTime} label={t("task.field.addTime")} hint={t("task.field.addTimeHint")} />
      {addTime ? (
        <label className="block">
          {t("task.field.addTime")}
          <input className="field" lang="sv-SE" type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
        </label>
      ) : null}
    </>
  );
}

export function TaskForm({ task, assigneeId, onDone }: { task?: Task; assigneeId?: string; onDone: () => void }) {
  const { bump, toast } = useApp();
  const today = stockholmToday();
  const { employees } = usePeopleAndAreas();
  const [title, setTitle] = useState(task?.title ?? "");
  const [due, setDue] = useState(task?.dueAt ? localDate(new Date(task.dueAt)) : today);
  const [addTime, setAddTime] = useState(Boolean(task && task.dueAt && !task.allDay));
  const [time, setTime] = useState(task && task.dueAt && !task.allDay ? formatHm(task.dueAt) : nextFullHour());
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? "normal");
  const [assignee, setAssignee] = useState(task?.assigneeId ?? assigneeId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) { setError(t("validation.titleRequired")); return; }
    setSaving(true);
    setError(null);
    const body = {
      title: title.trim(),
      priority,
      assigneeId: assignee || null,
      allDay: !addTime,
      dueAt: addTime ? stockholmDateTime(due, time).toISOString() : due,
    };
    try {
      if (task) await api.patchTask(task.id, body);
      else await api.createTask(body);
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  async function remove() {
    if (!task) return;
    const snapshot = task;
    try {
      await api.deleteTask(task.id);
      bump();
      onDone();
      toast(t("task.deleted"), async () => {
        await api.createTask({
          title: snapshot.title,
          description: snapshot.description,
          priority: snapshot.priority,
          assigneeId: snapshot.assigneeId,
          allDay: snapshot.allDay,
          dueAt: snapshot.dueAt ? (snapshot.allDay ? localDate(new Date(snapshot.dueAt)) : snapshot.dueAt) : null,
        });
        bump();
      });
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <label className="block">
        {t("task.field.title")}
        <input className="field" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} required />
      </label>
      <DueFields due={due} setDue={setDue} addTime={addTime} setAddTime={setAddTime} time={time} setTime={setTime} />
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("task.field.priority")}</p>
        <div className="wrap">
          {(["low", "normal", "high"] as const).map((p) => (
            <button key={p} type="button" className="chip" aria-pressed={priority === p} onClick={() => setPriority(p)}>
              {p === "low" ? t("task.priority.low") : p === "high" ? t("task.priority.high") : t("task.priority.medium")}
            </button>
          ))}
        </div>
      </div>
      <label className="block">
        {t("task.field.assignTo")}
        <select className="select" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
          <option value="">{t("task.assign.none")}</option>
          {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
        </select>
      </label>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{task ? t("common.save") : t("task.add")}</button>
      {task ? <button className="btn danger" type="button" onClick={() => void remove()}>{t("task.delete")}</button> : null}
    </form>
  );
}

export function FollowUpForm({ followUp, employeeId, onDone }: { followUp?: FollowUp; employeeId?: string; onDone: () => void }) {
  const { bump, toast } = useApp();
  const today = stockholmToday();
  const { employees, areas } = usePeopleAndAreas();
  const [title, setTitle] = useState(followUp?.title ?? "");
  const [due, setDue] = useState(followUp ? localDate(new Date(followUp.remindAt)) : today);
  const [addTime, setAddTime] = useState(Boolean(followUp && !followUp.allDay));
  const [time, setTime] = useState(followUp && !followUp.allDay ? formatHm(followUp.remindAt) : nextFullHour());
  const [agent, setAgent] = useState(followUp?.employeeId ?? employeeId ?? "");
  const [area, setArea] = useState(followUp?.workAreaId ?? "");
  const [repeat, setRepeat] = useState<FollowUpRepeat>(followUp?.repeat ?? "none");
  const [tag, setTag] = useState<FollowUpTag | "">(followUp?.tag ?? "");
  const [caseId, setCaseId] = useState(followUp?.caseId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) { setError(t("validation.titleRequired")); return; }
    setSaving(true);
    setError(null);
    const body = {
      title: title.trim(),
      allDay: !addTime,
      remindAt: addTime ? stockholmDateTime(due, time).toISOString() : due,
      employeeId: agent || null,
      workAreaId: area || null,
      repeat,
      tag: tag || null,
      caseId: caseId.trim() || null,
    };
    try {
      if (followUp) await api.patchFollowUp(followUp.id, body);
      else await api.createFollowUp(body);
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  async function remove() {
    if (!followUp) return;
    try {
      await api.deleteFollowUp(followUp.id);
      bump();
      onDone();
      toast(t("follow.delete"));
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <label className="block">
        {t("follow.field.title")}
        <input className="field" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} required />
      </label>
      <DueFields due={due} setDue={setDue} addTime={addTime} setAddTime={setAddTime} time={time} setTime={setTime} />
      <label className="block">
        {t("follow.field.case")}
        <input className="field" inputMode="text" value={caseId} placeholder={t("follow.caseHint")} onChange={(e) => setCaseId(e.target.value)} />
      </label>
      <label className="block">
        {t("follow.field.agent")}
        <select className="select" value={agent} onChange={(e) => setAgent(e.target.value)}>
          <option value="">{t("follow.noAgent")}</option>
          {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
        </select>
      </label>
      <label className="block">
        {t("follow.field.area")}
        <select className="select" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="">{t("follow.noArea")}</option>
          {areas.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("follow.field.repeat")}</p>
        <div className="wrap">
          {REPEATS.map((item) => (
            <button key={item} type="button" className="chip" aria-pressed={repeat === item} onClick={() => setRepeat(item)}>{repeatLabel(item)}</button>
          ))}
        </div>
      </div>
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("follow.field.tag")}</p>
        <div className="wrap">
          <button type="button" className="chip" aria-pressed={tag === ""} onClick={() => setTag("")}>{t("follow.noTag")}</button>
          {FOLLOW_TAGS.map((item) => (
            <button key={item} type="button" className="chip" aria-pressed={tag === item} onClick={() => setTag(item)}>{followTagLabel(item)}</button>
          ))}
        </div>
      </div>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{followUp ? t("common.save") : t("follow.add")}</button>
      {followUp ? <button className="btn danger" type="button" onClick={() => void remove()}>{t("follow.delete")}</button> : null}
    </form>
  );
}

export function NoteQuickForm({ employeeId, workAreaId, tag, onDone }: {
  employeeId?: string;
  workAreaId?: string;
  tag?: NoteTag;
  onDone: () => void;
}) {
  const { bump } = useApp();
  const { employees, areas } = usePeopleAndAreas();
  const [body, setBody] = useState("");
  const [agent, setAgent] = useState(employeeId ?? "");
  const [area, setArea] = useState(workAreaId ?? "");
  const [noteTag, setNoteTag] = useState<NoteTag | "">(tag ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) { setError(t("validation.noteRequired")); return; }
    setSaving(true);
    try {
      await api.createNote({
        body: body.trim(),
        employeeId: agent || null,
        workAreaId: area || null,
        tag: noteTag || null,
      });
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
        {t("note.field.body")}
        <textarea className="textarea" autoFocus value={body} placeholder={t("notes.placeholder")} onChange={(e) => setBody(e.target.value)} />
      </label>
      <TagAndLinks tag={noteTag} setTag={setNoteTag} agent={agent} setAgent={setAgent} area={area} setArea={setArea} employees={employees} areas={areas} />
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{t("common.save")}</button>
    </form>
  );
}

export function TagAndLinks({ tag, setTag, agent, setAgent, area, setArea, employees, areas }: {
  tag: NoteTag | "";
  setTag: (v: NoteTag | "") => void;
  agent: string;
  setAgent: (v: string) => void;
  area: string;
  setArea: (v: string) => void;
  employees: Employee[];
  areas: WorkArea[];
}) {
  return (
    <>
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("note.field.tag")}</p>
        <div className="wrap">
          <button type="button" className="chip" aria-pressed={tag === ""} onClick={() => setTag("")}>{t("common.all")}</button>
          {NOTE_TAGS.map((item) => (
            <button key={item} type="button" className="chip" aria-pressed={tag === item} onClick={() => setTag(item)}>{noteTagLabel(item)}</button>
          ))}
        </div>
      </div>
      <label className="block">
        {t("note.field.agent")}
        <select className="select" value={agent} onChange={(e) => setAgent(e.target.value)}>
          <option value="">{t("follow.noAgent")}</option>
          {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
        </select>
      </label>
      <label className="block">
        {t("note.field.area")}
        <select className="select" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="">{t("follow.noArea")}</option>
          {areas.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
    </>
  );
}

export function ShiftForm({ shift, employeeId, date, onDone }: {
  shift?: Shift;
  employeeId?: string;
  date?: string;
  onDone: () => void;
}) {
  const { bump, toast } = useApp();
  const today = stockholmToday();
  const { employees, areas } = usePeopleAndAreas();
  const [templates, setTemplates] = useState<ShiftTemplate[]>([]);
  const [employee, setEmployee] = useState(shift?.employeeId ?? employeeId ?? "");
  const [day, setDay] = useState(shift ? localDate(new Date(shift.startsAt)) : (date ?? today));
  const [start, setStart] = useState(shift ? formatHm(shift.startsAt) : "07:00");
  const [end, setEnd] = useState(shift ? formatHm(shift.endsAt) : "15:00");
  const [area, setArea] = useState(shift?.workAreaId ?? "");
  const [note, setNote] = useState(shift?.note ?? "");
  const [presetId, setPresetId] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { api.templates().then(setTemplates).catch(() => {}); }, []);

  function applyPreset(tpl: ShiftTemplate) {
    setPresetId(tpl.id);
    setStart(hm(tpl.startTime));
    setEnd(hm(tpl.endTime));
    setNaming(false);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!employee) { setError(t("validation.employeeRequired")); return; }
    if (hm(start) === hm(end)) { setError(t("validation.shiftTimes")); return; }
    setSaving(true);
    setError(null);
    try {
      if (naming && presetName.trim()) {
        const created = await api.createTemplate({ name: presetName.trim(), startTime: hm(start), endTime: hm(end) });
        setTemplates((list) => [...list, created]);
      }
      const body = { employeeId: employee, workAreaId: area || null, note: note.trim() || null };
      if (shift) {
        const span = shiftInterval(day, start, end);
        await api.patchShift(shift.id, { ...body, startsAt: span.startsAt.toISOString(), endsAt: span.endsAt.toISOString() });
      } else {
        const dates = repeat ? Array.from({ length: 8 }, (_, i) => addDays(day, i * 7)) : [day];
        for (const d of dates) {
          const span = shiftInterval(d, start, end);
          await api.createShift({ ...body, startsAt: span.startsAt.toISOString(), endsAt: span.endsAt.toISOString() });
        }
      }
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  async function remove() {
    if (!shift) return;
    try {
      await api.deleteShift(shift.id);
      bump();
      onDone();
      toast(t("shift.deleted"));
    } catch (err) {
      setError(errorText(err));
    }
  }

  const overnight = hm(end) < hm(start);
  return (
    <form onSubmit={save} className="stack">
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("shift.field.employee")}</p>
        <div className="wrap">
          {employees.map((emp) => (
            <button key={emp.id} type="button" className="chip" aria-pressed={employee === emp.id} onClick={() => setEmployee(emp.id)}>{emp.name}</button>
          ))}
        </div>
      </div>
      <label className="block">
        {t("shift.field.day")}
        <input className="field" lang="sv-SE" type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} required />
      </label>
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("shift.field.preset")}</p>
        {templates.length ? (
          <div className="stack">
            {templates.map((tpl) => (
              <button key={tpl.id} type="button" className="preset" aria-pressed={presetId === tpl.id} onClick={() => applyPreset(tpl)}>
                <strong>{tpl.name}</strong>
                <span className="muted">{hm(tpl.startTime)}–{hm(tpl.endTime)}{tpl.overnight ? ` ${t("shift.overnight")}` : ""}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="dashed">
            <strong>{t("shift.preset.empty.title")}</strong>
            <span className="muted">{t("shift.preset.empty.body")}</span>
          </div>
        )}
        <button type="button" className="btn ghost" onClick={() => setNaming((v) => !v)}>{t("shift.preset.new")}</button>
        {naming ? (
          <label className="block">
            {t("presets.name")}
            <input className="field" value={presetName} onChange={(e) => setPresetName(e.target.value)} />
          </label>
        ) : null}
      </div>
      <div className="row">
        <label className="block grow">
          {t("shift.field.start")}
          <input className="field" lang="sv-SE" type="time" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label className="block grow">
          {t("shift.field.end")}
          <input className="field" lang="sv-SE" type="time" value={end} onChange={(e) => setEnd(e.target.value)} required />
        </label>
      </div>
      {overnight ? <p className="muted">{t("shift.overnight")} nästa dag</p> : null}
      <label className="block">
        {t("shift.field.area")}
        <select className="select" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="">{t("shift.noArea")}</option>
          {areas.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label className="block">
        {t("shift.field.note")}
        <input className="field" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {!shift ? <Switch checked={repeat} onChange={setRepeat} label={t("shift.repeatWeekly")} /> : null}
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{shift ? t("common.save") : t("shift.add")}</button>
      {shift ? <button className="btn danger" type="button" onClick={() => void remove()}>{t("shift.delete")}</button> : null}
    </form>
  );
}

export function EmployeeForm({ employee, onDone }: { employee?: Employee; onDone: () => void }) {
  const { bump } = useApp();
  const { areas } = usePeopleAndAreas();
  const [name, setName] = useState(employee?.name ?? "");
  const [role, setRole] = useState(employee?.roleTitle ?? "");
  const [phone, setPhone] = useState(employee?.phone ?? "");
  const [email, setEmail] = useState(employee?.email ?? "");
  const [started, setStarted] = useState(employee?.startDate ?? employee?.startedOn ?? "");
  const initialBirthday = employee?.birthday ?? "";
  const [birthMonth, setBirthMonth] = useState(initialBirthday.slice(0, 2));
  const [birthDay, setBirthDay] = useState(initialBirthday.slice(3, 5));
  const [skills, setSkills] = useState(employee?.skills ?? "");
  const [goals, setGoals] = useState(employee?.goals ?? "");
  const [areaIds, setAreaIds] = useState<string[]>(employee?.workAreaIds ?? []);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function toggleArea(id: string) {
    setAreaIds((curr) => curr.includes(id) ? curr.filter((item) => item !== id) : [...curr, id]);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError(t("validation.nameRequired")); return; }
    setSaving(true);
    const body = {
      name: name.trim(),
      roleTitle: role.trim() || null,
      phone: phone.trim() || null,
      email: email.trim() || null,
      startDate: started || null,
      startedOn: started || null,
      birthday: birthMonth && birthDay ? `${birthMonth}-${birthDay}` : null,
      skills,
      goals,
      workAreaIds: areaIds,
    };
    try {
      if (employee) await api.patchEmployee(employee.id, body);
      else await api.createEmployee(body);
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
        {t("agent.field.name")}
        <input className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label className="block">
        {t("agent.field.role")}
        <input className="field" value={role} onChange={(e) => setRole(e.target.value)} />
      </label>
      <label className="block">
        {t("agent.field.phone")}
        <input className="field" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </label>
      <label className="block">
        {t("agent.field.email")}
        <input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="block">
        {t("agent.field.started")}
        <input className="field" lang="sv-SE" type="date" value={started} onChange={(e) => setStarted(e.target.value)} />
      </label>
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("agent.field.birthday")} <span className="muted">({t("common.optional")})</span></p>
        <div className="row">
          <label className="block grow">
            {t("agent.field.birthdayMonth")}
            <select className="select" value={birthMonth} onChange={(e) => setBirthMonth(e.target.value)}>
              <option value="">{t("common.none")}</option>
              {["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].map((month) => (
                <option key={month} value={month}>{month}</option>
              ))}
            </select>
          </label>
          <label className="block grow">
            {t("agent.field.birthdayDay")}
            <select className="select" value={birthDay} onChange={(e) => setBirthDay(e.target.value)}>
              <option value="">{t("common.none")}</option>
              {Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, "0")).map((day) => (
                <option key={day} value={day}>{Number(day)}</option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("agent.areas")}</p>
        <div className="wrap">
          {areas.map((item) => (
            <button key={item.id} type="button" className="chip" aria-pressed={areaIds.includes(item.id)} onClick={() => toggleArea(item.id)}>{item.name}</button>
          ))}
        </div>
      </div>
      <label className="block">
        {t("agent.skills")}
        <input className="field" value={skills} onChange={(e) => setSkills(e.target.value)} />
      </label>
      <label className="block">
        {t("agent.goals")}
        <textarea className="textarea" value={goals} onChange={(e) => setGoals(e.target.value)} />
      </label>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{employee ? t("common.save") : t("team.addAgent")}</button>
    </form>
  );
}

export function WorkAreaForm({ area, onDone }: { area?: WorkArea; onDone: () => void }) {
  const { bump } = useApp();
  const [name, setName] = useState(area?.name ?? "");
  const [minStaff, setMinStaff] = useState(String(area?.minStaff ?? 1));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError(t("validation.nameRequired")); return; }
    const parsed = Number(minStaff);
    if (!Number.isInteger(parsed) || parsed < 0) { setError(t("area.minStaff")); return; }
    setSaving(true);
    try {
      if (area) await api.patchWorkArea(area.id, { name: name.trim(), minStaff: parsed });
      else await api.createWorkArea({ name: name.trim(), minStaff: parsed });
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
        {t("area.name")}
        <input className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label className="block">
        {t("area.minStaff")}
        <input className="field" inputMode="numeric" min={0} step={1} type="number" value={minStaff} onChange={(e) => setMinStaff(e.target.value)} />
        <span className="muted">{t("area.minStaffHint")}</span>
      </label>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{t("common.save")}</button>
    </form>
  );
}

export function AbsenceForm({ absence, employeeId, onDone }: { absence?: Absence; employeeId?: string; onDone: () => void }) {
  const { bump } = useApp();
  const today = stockholmToday();
  const { employees } = usePeopleAndAreas();
  const [agent, setAgent] = useState(absence?.employeeId ?? employeeId ?? "");
  const [kind, setKind] = useState<AbsenceKind>(absence?.kind ?? "sick");
  const [start, setStart] = useState(absence?.startsOn ?? today);
  const [end, setEnd] = useState(absence?.endsOn ?? today);
  const [note, setNote] = useState(absence?.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!agent) { setError(t("validation.employeeRequired")); return; }
    setSaving(true);
    const body = { employeeId: agent, kind, startsOn: start, endsOn: end, note: note.trim() || null };
    try {
      if (absence) await api.patchAbsence(absence.id, body);
      else await api.createAbsence(body);
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  async function remove() {
    if (!absence) return;
    try {
      await api.deleteAbsence(absence.id);
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <label className="block">
        {t("shift.field.employee")}
        <select className="select" value={agent} onChange={(e) => setAgent(e.target.value)} required>
          <option value="">{t("follow.noAgent")}</option>
          {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
        </select>
      </label>
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("absence.kind")}</p>
        <div className="wrap">
          {ABSENCE_KINDS.map((item) => (
            <button key={item} type="button" className="chip" aria-pressed={kind === item} onClick={() => setKind(item)}>{absenceLabel(item)}</button>
          ))}
        </div>
      </div>
      <div className="row">
        <label className="block grow">
          {t("absence.start")}
          <input className="field" lang="sv-SE" type="date" value={start} onChange={(e) => e.target.value && setStart(e.target.value)} required />
        </label>
        <label className="block grow">
          {t("absence.end")}
          <input className="field" lang="sv-SE" type="date" value={end} onChange={(e) => e.target.value && setEnd(e.target.value)} required />
        </label>
      </div>
      <label className="block">
        {t("absence.note")}
        <input className="field" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{t("common.save")}</button>
      {absence ? <button className="btn danger" type="button" onClick={() => void remove()}>{t("absence.delete")}</button> : null}
    </form>
  );
}

export function CoachingForm({ employeeId, onDone }: { employeeId: string; onDone: () => void }) {
  const { bump } = useApp();
  const [kind, setKind] = useState<CoachingKind>("praise");
  const [body, setBody] = useState("");
  const [remind, setRemind] = useState(false);
  const [weeks, setWeeks] = useState<2 | 4>(2);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) { setError(t("validation.noteRequired")); return; }
    setSaving(true);
    try {
      await api.createCoaching({
        employeeId,
        kind,
        body: body.trim(),
        remindEveryWeeks: remind ? weeks : null,
      });
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("coach.kind")}</p>
        <div className="wrap">
          {COACH_KINDS.map((item) => (
            <button key={item} type="button" className="chip" aria-pressed={kind === item} onClick={() => setKind(item)}>{coachLabel(item)}</button>
          ))}
        </div>
      </div>
      <label className="block">
        {t("coach.body")}
        <textarea className="textarea" autoFocus value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      <Switch checked={remind} onChange={setRemind} label={t("coach.remind")} />
      {remind ? (
        <div className="wrap">
          <button type="button" className="chip" aria-pressed={weeks === 2} onClick={() => setWeeks(2)}>{t("coach.every2")}</button>
          <button type="button" className="chip" aria-pressed={weeks === 4} onClick={() => setWeeks(4)}>{t("coach.every4")}</button>
        </div>
      ) : null}
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{t("common.save")}</button>
    </form>
  );
}

export function TemplateForm({ template, onDone }: { template?: ShiftTemplate; onDone: () => void }) {
  const { bump } = useApp();
  const [name, setName] = useState(template?.name ?? "");
  const [start, setStart] = useState(template ? hm(template.startTime) : "07:00");
  const [end, setEnd] = useState(template ? hm(template.endTime) : "15:00");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError(t("validation.nameRequired")); return; }
    if (hm(start) === hm(end)) { setError(t("validation.shiftTimes")); return; }
    setSaving(true);
    const body = { name: name.trim(), startTime: hm(start), endTime: hm(end) };
    try {
      if (template) await api.patchTemplate(template.id, body);
      else await api.createTemplate(body);
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  async function remove() {
    if (!template) return;
    try {
      await api.deleteTemplate(template.id);
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <label className="block">
        {t("presets.name")}
        <input className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <div className="row">
        <label className="block grow">
          {t("shift.field.start")}
          <input className="field" lang="sv-SE" type="time" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label className="block grow">
          {t("shift.field.end")}
          <input className="field" lang="sv-SE" type="time" value={end} onChange={(e) => setEnd(e.target.value)} required />
        </label>
      </div>
      {hm(end) <= hm(start) ? <p className="muted">{hm(start)}–{hm(end)} {t("shift.overnight")}</p> : null}
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{t("common.save")}</button>
      {template ? <button className="btn danger" type="button" onClick={() => void remove()}>{t("common.delete")}</button> : null}
    </form>
  );
}

export function ResponseTemplateForm({ template, onDone }: { template?: ResponseTemplate; onDone: () => void }) {
  const { bump, toast } = useApp();
  const [title, setTitle] = useState(template?.title ?? "");
  const [category, setCategory] = useState(template?.category ?? "");
  const [body, setBody] = useState(template?.body ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) { setError(t("validation.titleRequired")); return; }
    if (!body.trim()) { setError(t("validation.noteRequired")); return; }
    setSaving(true);
    const payload = { title: title.trim(), category: category.trim() || "allmänt", body: body.trim() };
    try {
      if (template) await api.patchResponseTemplate(template.id, payload);
      else await api.createResponseTemplate(payload);
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  async function remove() {
    if (!template) return;
    try {
      await api.deleteResponseTemplate(template.id);
      bump();
      onDone();
      toast(t("replies.delete"));
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <label className="block">
        {t("replies.field.title")}
        <input className="field" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} required />
      </label>
      <label className="block">
        {t("replies.field.category")}
        <input className="field" value={category} placeholder="allmänt" onChange={(e) => setCategory(e.target.value)} />
      </label>
      <label className="block">
        {t("replies.field.body")}
        <textarea className="textarea" value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{template ? t("common.save") : t("replies.new")}</button>
      {template ? <button className="btn danger" type="button" onClick={() => void remove()}>{t("common.delete")}</button> : null}
    </form>
  );
}

export function AccountForm({ onLoggedOut }: { onLoggedOut: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function logout(all = false) {
    setBusy(true);
    try {
      if (all) await api.logoutAll();
      else await api.logout();
      onLoggedOut();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      {isLocalMode ? <p className="muted">{t("backup.localNote")}</p> : null}
      <button type="button" className="btn primary" disabled={busy} onClick={() => void logout(false)}>{t("account.logout")}</button>
      <button type="button" className="btn secondary" disabled={busy} onClick={() => void logout(true)}>{t("account.logoutAll")}</button>
      <FieldError>{error}</FieldError>
    </div>
  );
}

export { absenceLabel, coachLabel, followTagLabel, noteTagLabel, repeatLabel, mondayOf };
