import { useEffect, useState, type FormEvent } from "react";
import { api, errorText, isLocalMode } from "../api/client";
import type { Category, Employee, Shift, ShiftTemplate, Task, TaskPriority, Transaction, TxKind } from "../api/types";
import { useApp } from "../app/context";
import { FieldError, Segmented, Switch } from "../components/Ui";
import { formatSek, minorToInput, parseAmountToMinor, popAmountKey, pushAmountKey } from "../lib/money";
import { addDays, addMonths, formatDay, formatHm, hm, localDate, nextFullHour, shiftInterval, stockholmToday, templateOvernight } from "../lib/time";
import { t } from "../strings";

function Keypad({ value, setValue }: { value: string; setValue: (fn: (v: string) => string) => void }) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el?.closest("input, textarea, select")) return;
      if (/^\d$/.test(e.key) || e.key === "," || e.key === ".") {
        e.preventDefault();
        setValue((v) => pushAmountKey(v, e.key === "." ? "," : e.key));
      } else if (e.key === "Backspace") {
        e.preventDefault();
        setValue((v) => popAmountKey(v));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setValue]);

  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0", "del"] as const;
  return (
    <div>
      <p className="amount amount-xl" aria-live="polite" style={{ margin: "4px 0 12px" }}>{value || "0"} kr</p>
      <div className="keypad">
        {keys.map((k) => (
          <button
            key={k}
            type="button"
            className="key"
            aria-label={k === "del" ? t("tx.deleteDigit") : k === "," ? "komma" : k}
            onClick={() => setValue((v) => (k === "del" ? popAmountKey(v) : pushAmountKey(v, k)))}
          >
            {k === "del" ? "⌫" : k}
          </button>
        ))}
      </div>
    </div>
  );
}

const SEED_EXPENSE = ["Mat", "Restaurang", "Transport", "Boende", "Hälsa", "Nöje", "Övrigt"];

function orderCategories(cats: Category[], txs: Transaction[], kind: TxKind): Category[] {
  const counts = new Map<string, number>();
  for (const tx of txs) {
    if (tx.kind === kind && tx.categoryId) counts.set(tx.categoryId, (counts.get(tx.categoryId) ?? 0) + 1);
  }
  const seed = kind === "expense" ? SEED_EXPENSE : ["Lön"];
  return cats.filter((c) => c.kind === kind && !c.archived).sort((a, b) => {
    const diff = (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0);
    if (diff) return diff;
    const ia = seed.indexOf(a.name);
    const ib = seed.indexOf(b.name);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.name.localeCompare(b.name, "sv");
  });
}

export function TaskForm({ task, assigneeId, onDone }: { task?: Task; assigneeId?: string; onDone: () => void }) {
  const { bump, toast } = useApp();
  const today = stockholmToday();
  const [title, setTitle] = useState(task?.title ?? "");
  const [due, setDue] = useState(task?.dueAt ? localDate(new Date(task.dueAt)) : today);
  const [addTime, setAddTime] = useState(Boolean(task && task.dueAt && !task.allDay));
  const [time, setTime] = useState(task && task.dueAt && !task.allDay ? formatHm(task.dueAt) : nextFullHour());
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? "normal");
  const [assignee, setAssignee] = useState(task?.assigneeId ?? assigneeId ?? "");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { api.employees({ active: "true" }).then(setEmployees).catch(() => {}); }, []);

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
      dueAt: addTime ? stockholmDateTimeSafe(due, time) : due,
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
      toast(t("task.delete"), async () => {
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

  const mode = due === today ? "today" : due === addDays(today, 1) ? "tomorrow" : "pick";
  return (
    <form onSubmit={save} className="stack">
      <label className="block">
        {t("task.field.title")}
        <input className="field" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} required />
      </label>
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("task.field.due")}</p>
        <div className="wrap">
          <button type="button" className="chip" aria-pressed={mode === "today"} onClick={() => setDue(today)}>{t("task.due.today")}</button>
          <button type="button" className="chip" aria-pressed={mode === "tomorrow"} onClick={() => setDue(addDays(today, 1))}>{t("task.due.tomorrow")}</button>
          <label className="chip" aria-pressed={mode === "pick"} style={{ gap: 6 }}>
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
          <option value="">{t("task.assign.me")}</option>
          {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
        </select>
      </label>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{task ? t("common.save") : t("task.add")}</button>
      {task ? <button className="btn danger" type="button" onClick={remove}>{t("task.delete")}</button> : null}
    </form>
  );
}

function stockholmDateTimeSafe(date: string, time: string): string {
  const { startsAt } = shiftInterval(date, time || "00:00", "23:59");
  return startsAt.toISOString();
}

export function ShiftForm({ shift, employeeId, date, embedded, onDone }: {
  shift?: Shift;
  employeeId?: string;
  date?: string;
  embedded?: boolean;
  onDone: () => void;
}) {
  const { bump, navigate, closeSheet, toast } = useApp();
  const today = stockholmToday();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [templates, setTemplates] = useState<ShiftTemplate[]>([]);
  const [employee, setEmployee] = useState(shift?.employeeId ?? employeeId ?? "");
  const [day, setDay] = useState(shift ? localDate(new Date(shift.startsAt)) : (date ?? today));
  const [start, setStart] = useState(shift ? formatHm(shift.startsAt) : "07:00");
  const [end, setEnd] = useState(shift ? formatHm(shift.endsAt) : "15:00");
  const [presetId, setPresetId] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [savePreset, setSavePreset] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.employees({ active: "true" }).then(setEmployees).catch(() => {});
    api.templates().then(setTemplates).catch(() => {});
  }, []);

  function applyPreset(tpl: ShiftTemplate) {
    setPresetId(tpl.id);
    setStart(hm(tpl.startTime));
    setEnd(hm(tpl.endTime));
    setNaming(false);
  }

  async function createPreset() {
    if (!presetName.trim()) { setError(t("validation.titleRequired")); return false; }
    if (hm(start) === hm(end)) { setError(t("validation.shiftTimes")); return false; }
    const created = await api.createTemplate({ name: presetName.trim(), startTime: hm(start), endTime: hm(end) });
    setTemplates((list) => [...list, created].sort((a, b) => a.startTime.localeCompare(b.startTime)));
    setPresetId(created.id);
    setPresetName("");
    setNaming(false);
    setSavePreset(false);
    return true;
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!employee) { setError(t("validation.employeeRequired")); return; }
    if (hm(start) === hm(end)) { setError(t("validation.shiftTimes")); return; }
    setSaving(true);
    setError(null);
    try {
      if ((savePreset || naming) && presetName.trim()) {
        const ok = await createPreset();
        if (!ok) { setSaving(false); return; }
      }
      if (shift) {
        const span = shiftInterval(day, start, end);
        await api.patchShift(shift.id, { employeeId: employee, startsAt: span.startsAt.toISOString(), endsAt: span.endsAt.toISOString() });
      } else {
        const dates = repeat ? Array.from({ length: 8 }, (_, i) => addDays(day, i * 7)) : [day];
        let made = 0;
        for (const d of dates) {
          const span = shiftInterval(d, start, end);
          try {
            await api.createShift({ employeeId: employee, startsAt: span.startsAt.toISOString(), endsAt: span.endsAt.toISOString() });
            made += 1;
          } catch (err) {
            if (made === 0) throw err;
            throw new Error(`${errorText(err)} ${t("shift.savedSome", { n: made })}`);
          }
        }
      }
      bump();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : errorText(err));
      setSaving(false);
    }
  }

  async function remove() {
    if (!shift) return;
    const snapshot = shift;
    try {
      await api.deleteShift(shift.id);
      bump();
      onDone();
      toast(t("shift.delete"), async () => {
        await api.createShift({
          employeeId: snapshot.employeeId,
          startsAt: snapshot.startsAt,
          endsAt: snapshot.endsAt,
          location: snapshot.location,
          note: snapshot.note,
        });
        bump();
      });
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
        {!employees.length ? <p className="muted">{t("team.empty.title")}</p> : null}
      </div>
      <label className="block">
        {t("shift.field.day")}
        <input className="field" lang="sv-SE" type="date" value={day} onChange={(e) => setDay(e.target.value)} required />
      </label>
      <div>
        <div className="spread">
          <p className="section-label" style={{ margin: 0 }}>{t("shift.field.preset")}</p>
          <button type="button" className="btn ghost inline" onClick={() => { closeSheet(); navigate({ name: "presets" }); }}>{t("team.managePresets")}</button>
        </div>
        {templates.length === 0 ? (
          <div className="card dashed">
            <strong>{t("shift.preset.empty.title")}</strong>
            <p className="muted" style={{ margin: "4px 0 8px" }}>{t("shift.preset.empty.body")}</p>
            <button type="button" className="btn secondary" onClick={() => setNaming(true)}>{t("shift.preset.add")}</button>
          </div>
        ) : (
          <div className="stack">
            {templates.map((tpl) => {
              const night = tpl.overnight || templateOvernight(tpl.startTime, tpl.endTime);
              const label = `${tpl.name} · ${hm(tpl.startTime)}–${hm(tpl.endTime)}${night ? " " + t("shift.overnight") : ""}`;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  className="preset"
                  aria-pressed={presetId === tpl.id}
                  aria-label={night ? `${tpl.name}, ${hm(tpl.startTime)} till ${hm(tpl.endTime)} nästa dag` : label}
                  onClick={() => applyPreset(tpl)}
                >
                  <strong>{tpl.name}</strong>
                  <span className="muted">{hm(tpl.startTime)}–{hm(tpl.endTime)}{night ? ` ${t("shift.overnight")}` : ""}</span>
                </button>
              );
            })}
            <button type="button" className="preset dashed" onClick={() => setNaming(true)}>
              <strong>{t("shift.preset.new")}</strong>
              <span className="muted">{t("shift.preset.newHint")}</span>
            </button>
          </div>
        )}
      </div>
      {naming || (templates.length === 0 && savePreset) ? (
        <label className="block">
          {t("presets.name")}
          <input className="field" value={presetName} onChange={(e) => setPresetName(e.target.value)} />
        </label>
      ) : null}
      {naming ? <button type="button" className="btn secondary" onClick={() => createPreset().catch((err) => setError(errorText(err)))}>{t("presets.add")}</button> : null}
      <div className="spread">
        <label className="block grow">
          {t("shift.field.start")}
          <input className="field" lang="sv-SE" type="time" aria-label={t("shift.startPlaceholder")} value={start} onChange={(e) => { setStart(e.target.value); setPresetId(null); }} required />
        </label>
        <label className="block grow">
          {t("shift.field.end")}
          <input className="field" lang="sv-SE" type="time" aria-label={t("shift.endPlaceholder")} value={end} onChange={(e) => { setEnd(e.target.value); setPresetId(null); }} required />
        </label>
      </div>
      {overnight ? <p className="muted" style={{ margin: 0 }}>{hm(start)} till {hm(end)} nästa dag ({t("shift.overnight")})</p> : null}
      {templates.length === 0 ? <Switch checked={savePreset} onChange={setSavePreset} label={t("shift.saveAsPreset")} /> : null}
      {!shift ? <Switch checked={repeat} onChange={setRepeat} label={t("shift.repeatWeekly")} /> : null}
      {!embedded ? null : null}
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{shift ? t("common.save") : t("shift.add")}</button>
      {shift ? <button className="btn danger" type="button" onClick={remove}>{t("shift.delete")}</button> : null}
    </form>
  );
}

export function ExpenseForm({ transaction, onDone }: { transaction?: Transaction; onDone: () => void }) {
  const { bump, toast } = useApp();
  const [kind, setKind] = useState<TxKind>(transaction?.kind ?? "expense");
  const [amount, setAmount] = useState(transaction ? minorToInput(transaction.amountMinor) : "");
  const [date, setDate] = useState(transaction?.occurredOn ?? stockholmToday());
  const [categoryId, setCategoryId] = useState(transaction?.categoryId ?? localStorage.getItem("leo.category.expense") ?? "");
  const [note, setNote] = useState(transaction?.description ?? "");
  const [categories, setCategories] = useState<Category[]>([]);
  const [txs, setTxs] = useState<Transaction[]>([]);
  const [summarySpent, setSummarySpent] = useState<Map<string, { spent: number; limit: number | null }>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showDate, setShowDate] = useState(false);

  useEffect(() => {
    api.categories().then(setCategories).catch(() => {});
    api.transactions().then(setTxs).catch(() => {});
  }, []);

  useEffect(() => {
    api.summary(date.slice(0, 7)).then((s) => {
      const map = new Map<string, { spent: number; limit: number | null }>();
      for (const row of s.byCategory) if (row.categoryId) map.set(row.categoryId, { spent: row.spent, limit: row.limit });
      setSummarySpent(map);
    }).catch(() => {});
  }, [date]);

  const choices = orderCategories(categories, txs, kind);
  useEffect(() => {
    if (!choices.length) return;
    if (!choices.some((c) => c.id === categoryId)) {
      const stored = localStorage.getItem(`leo.category.${kind}`);
      setCategoryId(choices.find((c) => c.id === stored)?.id ?? choices[0]?.id ?? "");
    }
  }, [kind, choices, categoryId]);

  const selected = choices.find((c) => c.id === categoryId);
  const minor = parseAmountToMinor(amount);
  let helper: string | null = null;
  if (kind === "expense" && selected && minor) {
    const row = summarySpent.get(selected.id);
    if (row?.limit != null) {
      let spent = row.spent;
      if (transaction && transaction.kind === "expense" && transaction.categoryId === selected.id && transaction.occurredOn.slice(0, 7) === date.slice(0, 7)) {
        spent -= transaction.amountMinor;
      }
      const after = row.limit - spent - minor;
      helper = t("tx.remainingAfter", { category: selected.name, amount: formatSek(after), limit: formatSek(row.limit) });
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    const value = parseAmountToMinor(amount);
    if (!value) { setError(t("validation.amountRequired")); return; }
    if (choices.length && !categoryId) { setError(t("validation.categoryRequired")); return; }
    setSaving(true);
    setError(null);
    const body = { kind, amountMinor: value, occurredOn: date, categoryId: categoryId || null, description: note.trim() || null };
    try {
      if (transaction) await api.patchTransaction(transaction.id, body);
      else await api.createTransaction(body);
      if (categoryId) localStorage.setItem(`leo.category.${kind}`, categoryId);
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  async function remove() {
    if (!transaction) return;
    const snapshot = transaction;
    try {
      await api.deleteTransaction(snapshot.id);
      bump();
      onDone();
      toast(t("common.delete"), async () => {
        await api.createTransaction({
          kind: snapshot.kind,
          amountMinor: snapshot.amountMinor,
          occurredOn: snapshot.occurredOn,
          categoryId: snapshot.categoryId,
          description: snapshot.description,
        });
        bump();
      });
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <Segmented
        label={t("tx.category")}
        value={kind}
        onChange={setKind}
        options={[{ value: "expense", label: t("tx.type.expense") }, { value: "income", label: t("tx.type.income") }]}
      />
      <button type="button" className="btn ghost" onClick={() => setShowDate((v) => !v)}>
        {formatDay(date)} · {t("tx.changeDate")}
      </button>
      {showDate ? <input className="field" lang="sv-SE" type="date" value={date} onChange={(e) => setDate(e.target.value)} /> : null}
      <Keypad value={amount} setValue={setAmount} />
      <div>
        <p className="section-label" style={{ marginTop: 0 }}>{t("tx.category")}</p>
        <div className="wrap">
          {choices.map((c) => (
            <button key={c.id} type="button" className="chip" aria-pressed={categoryId === c.id} onClick={() => setCategoryId(c.id)}>{c.name}</button>
          ))}
        </div>
      </div>
      {helper ? <p className="muted" style={{ margin: 0 }}>{helper}</p> : null}
      <label className="block">
        {t("tx.note")}
        <input className="field" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <FieldError>{error}</FieldError>
      <div className="sheet-actions">
        <button className="btn primary" type="submit" disabled={saving}>{kind === "income" ? t("tx.saveIncome") : t("tx.saveExpense")}</button>
        {transaction ? <button className="btn danger" type="button" onClick={remove}>{t("common.delete")}</button> : null}
      </div>
    </form>
  );
}

export function NoteQuickForm({ employeeId, taskId, onDone }: { employeeId?: string; taskId?: string; onDone: () => void }) {
  const { bump } = useApp();
  const [text, setText] = useState("");
  const [link, setLink] = useState<"none" | "employee" | "task">(employeeId ? "employee" : taskId ? "task" : "none");
  const [emp, setEmp] = useState(employeeId ?? "");
  const [task, setTask] = useState(taskId ?? "");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.employees({ active: "true" }).then(setEmployees).catch(() => {});
    api.tasks().then(setTasks).catch(() => {});
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body) { setError(t("validation.noteRequired")); return; }
    const title = body.split("\n")[0]?.trim() || null;
    setSaving(true);
    try {
      await api.createNote({
        body,
        title,
        employeeId: link === "employee" ? emp || null : null,
        taskId: link === "task" ? task || null : null,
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
        {t("quickAdd.tab.note")}
        <textarea className="textarea" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t("notes.placeholder")} />
      </label>
      <p className="section-label" style={{ marginTop: 0 }}>{t("note.linkedTo")}</p>
      <p className="muted" style={{ margin: 0 }}>{t("note.linkHint")}</p>
      <Segmented
        label={t("note.linkedTo")}
        value={link}
        onChange={setLink}
        options={[
          { value: "none", label: t("notes.filter.unlinked") },
          { value: "employee", label: t("tab.team") },
          { value: "task", label: t("quickAdd.tab.task") },
        ]}
      />
      {link === "employee" ? (
        <select className="select" value={emp} onChange={(e) => setEmp(e.target.value)} aria-label={t("note.linkEmployee")}>
          <option value="">{t("note.linkEmployee")}</option>
          {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
      ) : null}
      {link === "task" ? (
        <select className="select" value={task} onChange={(e) => setTask(e.target.value)} aria-label={t("note.linkTask")}>
          <option value="">{t("note.linkTask")}</option>
          {tasks.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      ) : null}
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{t("common.save")}</button>
    </form>
  );
}

export function EmployeeForm({ employee, onDone }: { employee?: Employee; onDone: () => void }) {
  const { bump } = useApp();
  const [name, setName] = useState(employee?.name ?? "");
  const [role, setRole] = useState(employee?.roleTitle ?? "");
  const [phone, setPhone] = useState(employee?.phone ?? "");
  const [email, setEmail] = useState(employee?.email ?? "");
  const [started, setStarted] = useState(employee?.startedOn ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError(t("validation.nameRequired")); return; }
    setSaving(true);
    const body = {
      name: name.trim(),
      roleTitle: role.trim() || null,
      phone: phone.trim() || null,
      email: email.trim() || null,
      startedOn: started || null,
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
      <label className="block">{t("employee.field.name")}<input className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} required /></label>
      <label className="block">{t("employee.field.role")}<input className="field" value={role} onChange={(e) => setRole(e.target.value)} /></label>
      <label className="block">{t("employee.field.phone")}<input className="field" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
      <label className="block">{t("employee.field.email")}<input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label className="block">{t("employee.field.started")}<input className="field" lang="sv-SE" type="date" value={started} onChange={(e) => setStarted(e.target.value)} /></label>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{employee ? t("common.save") : t("team.addEmployee")}</button>
    </form>
  );
}

export function BudgetForm({ categoryId, categoryName, month, onDone }: {
  categoryId: string;
  categoryName: string;
  month: string;
  limitMinor: number | null;
  onDone: () => void;
}) {
  const { bump } = useApp();
  const [amount, setAmount] = useState("");
  const [future, setFuture] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    const value = parseAmountToMinor(amount);
    if (!value) { setError(t("validation.amountRequired")); return; }
    setSaving(true);
    try {
      const months = future ? Array.from({ length: 12 }, (_, i) => addMonths(month, i)) : [month];
      await Promise.all(months.map((m) => api.putBudget({ month: m, categoryId, limitMinor: value })));
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <p className="muted" style={{ margin: 0 }}>{categoryName}</p>
      <Keypad value={amount} setValue={setAmount} />
      <Switch checked={future} onChange={setFuture} label={t("budgets.limit.future")} />
      <p className="muted" style={{ margin: 0 }}>{t("budgets.limit.noRemove")}</p>
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{t("common.save")}</button>
    </form>
  );
}

export function TemplateForm({ template, onDone }: { template?: ShiftTemplate; onDone: () => void }) {
  const { bump, toast } = useApp();
  const [name, setName] = useState(template?.name ?? "");
  const [start, setStart] = useState(template ? hm(template.startTime) : "07:00");
  const [end, setEnd] = useState(template ? hm(template.endTime) : "15:00");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const night = hm(end) < hm(start);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError(t("validation.titleRequired")); return; }
    if (hm(start) === hm(end)) { setError(t("validation.shiftTimes")); return; }
    setSaving(true);
    try {
      if (template) await api.patchTemplate(template.id, { name: name.trim(), startTime: hm(start), endTime: hm(end) });
      else await api.createTemplate({ name: name.trim(), startTime: hm(start), endTime: hm(end) });
      bump();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  async function remove() {
    if (!template) return;
    const snapshot = template;
    try {
      await api.deleteTemplate(snapshot.id);
      bump();
      onDone();
      toast(t("common.delete"), async () => {
        await api.createTemplate({ name: snapshot.name, startTime: hm(snapshot.startTime), endTime: hm(snapshot.endTime), location: snapshot.location });
        bump();
      });
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form onSubmit={save} className="stack">
      <label className="block">{t("presets.name")}<input className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="block">{t("shift.field.start")}<input className="field" lang="sv-SE" type="time" value={start} onChange={(e) => setStart(e.target.value)} /></label>
      <label className="block">{t("shift.field.end")}<input className="field" lang="sv-SE" type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      {night ? <p className="muted">{hm(start)} till {hm(end)} nästa dag</p> : null}
      <FieldError>{error}</FieldError>
      <button className="btn primary" type="submit" disabled={saving}>{t("common.save")}</button>
      {template ? <button type="button" className="btn danger" onClick={remove}>{t("common.delete")}</button> : null}
    </form>
  );
}

export function AccountForm({ onLoggedOut }: { onLoggedOut: () => void }) {
  const { user } = useApp();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go(all: boolean) {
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
      <p style={{ margin: 0, fontWeight: 700 }}>{user.name}</p>
      <p className="muted" style={{ margin: 0 }}>{user.email}</p>
      <FieldError>{error}</FieldError>
      {isLocalMode ? null : (
        <>
          <button type="button" className="btn primary" disabled={busy} onClick={() => go(false)}>{t("account.logout")}</button>
          <button type="button" className="btn secondary" disabled={busy} onClick={() => go(true)}>{t("account.logoutAll")}</button>
        </>
      )}
    </div>
  );
}
