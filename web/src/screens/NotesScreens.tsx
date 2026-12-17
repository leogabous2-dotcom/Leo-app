import { useEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "../api/client";
import type { Employee, Note, NoteWrite, Task } from "../api/types";
import { useApp } from "../app/context";
import { useLoad } from "../app/useLoad";
import { Icon } from "../components/Icons";
import { EmptyState, LoadGate, SearchField, SwipeRow } from "../components/Ui";
import { formatDay, formatHm, localDate, stockholmToday } from "../lib/time";
import { svCount, t } from "../strings";

type Filter = "all" | "team" | "tasks" | "unlinked";

export function NotesScreen() {
  const { route, epoch, openSheet } = useApp();
  const employeeId = route.name === "notes" ? route.employeeId : undefined;
  const taskId = route.name === "notes" ? route.taskId : undefined;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>(employeeId ? "team" : taskId ? "tasks" : "all");
  const load = useLoad(async () => {
    const [notes, employees, tasks] = await Promise.all([
      api.notes(query.trim() ? { q: query.trim() } : {}),
      api.employees(),
      api.tasks(),
    ]);
    return { notes, employees, tasks };
  }, [query, epoch]);

  return (
    <div className="pad">
      <header className="header" style={{ margin: "0 -16px" }}>
        <div>
          <h1 className="title">{t("notes.title")}</h1>
          <p className="muted" style={{ margin: "2px 0 8px" }}>{svCount(load.data?.notes.length ?? 0, "anteckning", "anteckningar")}</p>
        </div>
      </header>
      <SearchField label={t("notes.search")} value={query} onChange={setQuery} />
      <div className="hscroll" style={{ margin: "12px 0" }}>
        {([
          ["all", t("notes.filter.all")],
          ["team", t("notes.filter.team")],
          ["tasks", t("notes.filter.tasks")],
          ["unlinked", t("notes.filter.unlinked")],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" className="chip" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
        ))}
      </div>
      <LoadGate load={load}>
        {({ notes, employees, tasks }) => {
          const people = new Map(employees.map((e) => [e.id, e]));
          const taskMap = new Map(tasks.map((item) => [item.id, item]));
          const visible = notes.filter((note) => {
            if (employeeId && note.employeeId !== employeeId) return false;
            if (taskId && note.taskId !== taskId) return false;
            if (filter === "team") return Boolean(note.employeeId);
            if (filter === "tasks") return Boolean(note.taskId);
            if (filter === "unlinked") return !note.employeeId && !note.taskId;
            return true;
          });
          if (!visible.length) {
            return query ? <p className="muted">{t("state.noResults", { query })}</p> : (
              <EmptyState icon={<Icon name="notes" />} title={t("notes.empty.title")} action={<button type="button" className="btn primary" onClick={() => openSheet({ kind: "quick", tab: "note" })}>{t("notes.empty.action")}</button>} />
            );
          }
          const pinned = visible.filter((n) => n.pinned);
          const recent = visible.filter((n) => !n.pinned);
          return (
            <>
              <NoteGroup title={t("notes.pinned")} notes={pinned} people={people} tasks={taskMap} />
              <NoteGroup title={t("notes.recent")} notes={recent} people={people} tasks={taskMap} />
            </>
          );
        }}
      </LoadGate>
    </div>
  );
}

function NoteGroup({ title, notes, people, tasks }: {
  title: string;
  notes: Note[];
  people: Map<string, Employee>;
  tasks: Map<string, Task>;
}) {
  const { navigate, bump, toast } = useApp();
  if (!notes.length) return null;
  const today = stockholmToday();
  return (
    <section>
      <h2 className="section-label">{title}</h2>
      <div className="list">
        {notes.map((note) => {
          const heading = note.title?.trim() || note.body.split("\n")[0]?.trim() || t("notes.new");
          let preview = note.body.trim();
          if (heading && preview.startsWith(heading)) preview = preview.slice(heading.length).trim();
          else if (!note.title) preview = note.body.split("\n").slice(1).join(" ").trim();
          const when = localDate(new Date(note.updatedAt)) === today ? t("notes.today") : formatDay(note.updatedAt);
          const person = note.employeeId ? people.get(note.employeeId) : undefined;
          const task = note.taskId ? tasks.get(note.taskId) : undefined;
          return (
            <SwipeRow
              key={note.id}
              label={t("common.delete")}
              onDelete={async () => {
                try {
                  await api.deleteNote(note.id);
                  bump();
                  toast(t("note.delete"), async () => {
                    await api.createNote({ body: note.body, title: note.title, employeeId: note.employeeId, taskId: note.taskId, pinned: note.pinned });
                    bump();
                  });
                } catch (err) { toast(errorText(err)); }
              }}
            >
              <button type="button" className="note-card" onClick={() => navigate({ name: "note", id: note.id })}>
                <span className="spread"><strong>{heading}</strong><span className="muted">{when}</span></span>
                {preview ? <span className="muted" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{preview}</span> : null}
                {person ? <span className="badge accent link-badge">{person.name}</span> : null}
                {task ? <span className="badge link-badge">{t("notes.linkedTask", { title: task.title })}</span> : null}
              </button>
            </SwipeRow>
          );
        })}
      </div>
    </section>
  );
}

export function NoteEditor() {
  const { route, navigate, back, bump, openSheet, toast } = useApp();
  const noteRoute = route.name === "note" ? route : null;
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [employeeId, setEmployeeId] = useState<string | null>(noteRoute?.employeeId ?? null);
  const [taskId, setTaskId] = useState<string | null>(noteRoute?.taskId ?? null);
  const [pinned, setPinned] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const idRef = useRef<string | null>(noteRoute && noteRoute.id !== "new" ? noteRoute.id : null);
  const loaded = useRef(false);
  const dirty = useRef(false);

  useEffect(() => {
    api.employees().then(setEmployees).catch(() => {});
    api.tasks().then(setTasks).catch(() => {});
  }, []);

  useEffect(() => {
    if (!noteRoute || noteRoute.id === "new" || noteRoute.id === idRef.current && loaded.current) {
      loaded.current = true;
      return;
    }
    let cancel = false;
    api.notes().then((list) => {
      if (cancel) return;
      const note = list.find((n) => n.id === noteRoute.id);
      if (!note) { setError(t("state.loadError")); loaded.current = true; return; }
      setTitle(note.title ?? "");
      setBody(note.body);
      setEmployeeId(note.employeeId);
      setTaskId(note.taskId);
      setPinned(note.pinned);
      setSavedAt(formatHm(note.updatedAt));
      idRef.current = note.id;
      loaded.current = true;
      dirty.current = false;
    }).catch((err) => setError(errorText(err)));
    return () => { cancel = true; };
  }, [noteRoute]);

  const payload = useMemo<NoteWrite>(() => ({
    body: body.trim(),
    title: title.trim() || null,
    employeeId,
    taskId,
    pinned,
  }), [body, title, employeeId, taskId, pinned]);

  useEffect(() => {
    if (!loaded.current || !dirty.current) return;
    const handle = window.setTimeout(() => { void persist(payload); }, 700);
    return () => window.clearTimeout(handle);
  }, [payload]);

  async function persist(next: NoteWrite = payload) {
    if (!next.body) return;
    try {
      if (!idRef.current) {
        const created = await api.createNote(next);
        idRef.current = created.id;
        if (noteRoute) {
          navigate({
            name: "note",
            id: created.id,
            ...(next.employeeId ? { employeeId: next.employeeId } : {}),
            ...(next.taskId ? { taskId: next.taskId } : {}),
          }, "replace");
        }
        setSavedAt(formatHm(created.updatedAt));
      } else {
        const updated = await api.patchNote(idRef.current, next);
        setSavedAt(formatHm(updated.updatedAt));
      }
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }

  function edit(fn: () => void) {
    dirty.current = true;
    fn();
  }

  async function finish() {
    if (body.trim()) await persist();
    bump();
    back();
  }

  async function remove() {
    const snapshot = { body, title, employeeId, taskId, pinned, id: idRef.current };
    if (snapshot.id) {
      try { await api.deleteNote(snapshot.id); }
      catch (err) { setError(errorText(err)); return; }
    }
    bump();
    back();
    if (snapshot.body) {
      toast(t("note.delete"), async () => {
        await api.createNote({ body: snapshot.body, title: snapshot.title || null, employeeId: snapshot.employeeId, taskId: snapshot.taskId, pinned: snapshot.pinned });
        bump();
      });
    }
  }

  return (
    <div className="pad">
      <header className="header header-stack" style={{ margin: "0 -16px" }}>
        <button type="button" className="icon-btn" aria-label={t("common.back")} onClick={() => { void finish(); }}><Icon name="back" /></button>
        <h1 className="nav-title">{t("notes.new")}</h1>
        <button
          type="button"
          className="icon-btn"
          aria-label={t("common.more")}
          onClick={() => openSheet({
            kind: "menu",
            title: t("notes.new"),
            actions: [
              { id: "pin", label: pinned ? t("note.unpin") : t("note.pin"), run: () => edit(() => setPinned((v) => !v)) },
              { id: "delete", label: t("note.delete"), danger: true, run: () => { void remove(); } },
            ],
          })}
        >
          <Icon name="more" />
        </button>
      </header>
      <div className="stack">
        <input className="field" aria-label={t("note.field.title")} placeholder={t("note.field.title")} value={title} onChange={(e) => edit(() => setTitle(e.target.value))} />
        <textarea className="textarea" aria-label={t("note.field.body")} placeholder={t("notes.placeholder")} value={body} onChange={(e) => edit(() => setBody(e.target.value))} />
        <p className="section-label" style={{ marginTop: 0 }}>{t("note.linkedTo")}</p>
        <p className="muted" style={{ margin: 0 }}>{t("note.linkHint")}</p>
        <label className="block">
          {t("note.linkEmployee")}
          <select className="select" value={employeeId ?? ""} onChange={(e) => edit(() => { setEmployeeId(e.target.value || null); setTaskId(null); })}>
            <option value="">{t("note.unlink")}</option>
            {employees.filter((e) => e.active).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
        <label className="block">
          {t("note.linkTask")}
          <select className="select" value={taskId ?? ""} onChange={(e) => edit(() => { setTaskId(e.target.value || null); setEmployeeId(null); })}>
            <option value="">{t("note.unlink")}</option>
            {tasks.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        <p className="muted" role="status">{savedAt ? t("note.saved", { time: savedAt }) : ""}</p>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
        <button type="button" className="btn primary" onClick={() => { void finish(); }}>{t("common.done")}</button>
      </div>
    </div>
  );
}
