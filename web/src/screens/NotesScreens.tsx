import { useEffect, useState, type FormEvent } from "react";
import { api, errorText } from "../api/client";
import type { Employee, Note, NoteTag, WorkArea } from "../api/types";
import { useApp } from "../app/context";
import { useLoad } from "../app/useLoad";
import { Icon } from "../components/Icons";
import { EmptyState, FieldError, LoadGate, SearchButton, SearchField, Segmented, SwipeRow } from "../components/Ui";
import { EscalationContactsPanel } from "./Drop3BScreens";
import { RepliesPanel } from "./RepliesPanel";
import { formatDay, formatHm } from "../lib/time";
import { t } from "../strings";
import { TagAndLinks, noteTagLabel } from "./forms";

const TAGS: NoteTag[] = ["one_on_one", "coaching", "escalation", "handover"];

export function NotesScreen() {
  const { route, navigate, epoch, openSheet, bump, toast, openSearch } = useApp();
  const presetEmployee = route.name === "notes" ? route.employeeId : undefined;
  const presetArea = route.name === "notes" ? route.workAreaId : undefined;
  const presetTag = route.name === "notes" ? route.tag : undefined;
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<NoteTag | "">(presetTag ?? "");
  const view = route.name === "notes" && route.view === "replies" ? "replies" : route.name === "notes" && route.view === "contacts" ? "contacts" : "notes";
  const load = useLoad(async () => {
    const [notes, employees, areas, templates, contacts] = await Promise.all([api.notes(), api.employees(), api.workAreas(), api.responseTemplates(), api.escalationContacts()]);
    return { notes, employees, areas, templates, contacts };
  }, [epoch]);

  return (
    <LoadGate load={load}>
      {({ notes, employees, areas, templates, contacts }) => {
        const people = new Map(employees.map((employee) => [employee.id, employee]));
        const areaNames = new Map(areas.map((area) => [area.id, area.name]));
        const q = query.trim().toLocaleLowerCase("sv");
        const visible = notes.filter((note) => {
          if (presetEmployee && note.employeeId !== presetEmployee) return false;
          if (presetArea && note.workAreaId !== presetArea) return false;
          if (tag && note.tag !== tag) return false;
          if (!q) return true;
          return `${note.title ?? ""} ${note.body}`.toLocaleLowerCase("sv").includes(q);
        });
        return (
          <div className="pad stack">
            <header className="header" style={{ margin: "0 -16px" }}>
              <div>
                <h1 className="title">{view === "replies" ? t("replies.title") : view === "contacts" ? t("notes.segment.contacts") : t("notes.title")}</h1>
                <p className="muted" style={{ margin: "2px 0 0" }}>{view === "replies" ? templates.length : view === "contacts" ? contacts.length : t("notes.count", { n: visible.length })}</p>
              </div>
              <SearchButton onClick={openSearch} />
            </header>
            <Segmented
              triple
              label={t("notes.title")}
              value={view}
              onChange={(next) => navigate({
                name: "notes",
                ...(presetEmployee ? { employeeId: presetEmployee } : {}),
                ...(presetArea ? { workAreaId: presetArea } : {}),
                ...(presetTag ? { tag: presetTag } : {}),
                ...(next === "replies" ? { view: "replies" as const } : next === "contacts" ? { view: "contacts" as const } : {}),
              }, "replace")}
              options={[
                { value: "notes", label: t("notes.segment.notes") },
                { value: "replies", label: t("notes.segment.replies") },
                { value: "contacts", label: t("notes.segment.contacts") },
              ]}
            />
            {view === "replies" ? <RepliesPanel templates={templates} /> : view === "contacts" ? (
              <EscalationContactsPanel contacts={contacts} focusId={route.name === "notes" ? route.contactId : undefined} />
            ) : (
            <>
            <SearchField label={t("notes.search")} value={query} onChange={setQuery} />
            <div className="wrap">
              <button type="button" className="chip" aria-pressed={tag === ""} onClick={() => setTag("")}>{t("common.all")}</button>
              {TAGS.map((item) => (
                <button key={item} type="button" className="chip" aria-pressed={tag === item} onClick={() => setTag(item)}>{noteTagLabel(item)}</button>
              ))}
            </div>
            {visible.length === 0 ? (
              <EmptyState
                icon={<Icon name="notes" />}
                title={q ? t("state.noResults", { query }) : t("notes.empty.title")}
                action={<button type="button" className="btn primary" onClick={() => openSheet({ kind: "quick", tab: "note" })}>{t("notes.new")}</button>}
              />
            ) : (
              <div className="list">
                {visible.map((note) => (
                  <SwipeRow key={note.id} label={t("common.delete")} onDelete={() => { void api.deleteNote(note.id).then(() => { bump(); toast(t("note.deleted")); }).catch((err) => toast(errorText(err))); }}>
                    <button type="button" className="note-card" onClick={() => navigate({ name: "note", id: note.id })}>
                      <strong>{note.title || note.body.split("\n")[0]}</strong>
                      <span className="muted">{formatDay(note.updatedAt)} · {formatHm(note.updatedAt)}</span>
                      <span className="muted">{note.body.split("\n").slice(note.title ? 0 : 1).join(" ").slice(0, 120)}</span>
                      <span className="task-meta">
                        {note.tag ? <span className="badge accent">{noteTagLabel(note.tag)}</span> : null}
                        {note.employeeId ? <span className="badge">{people.get(note.employeeId)?.name}</span> : null}
                        {note.workAreaId ? <span className="badge">{areaNames.get(note.workAreaId)}</span> : null}
                        {note.pinned ? <span className="badge">{t("note.pin")}</span> : null}
                      </span>
                    </button>
                  </SwipeRow>
                ))}
              </div>
            )}
            </>
            )}
          </div>
        );
      }}
    </LoadGate>
  );
}

export function NoteEditor() {
  const { route, navigate, bump, toast, back } = useApp();
  const id = route.name === "note" ? route.id : "";
  const creating = id === "new";
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [areas, setAreas] = useState<WorkArea[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [tag, setTag] = useState<NoteTag | "">(route.name === "note" ? route.tag ?? "" : "");
  const [agent, setAgent] = useState(route.name === "note" ? route.employeeId ?? "" : "");
  const [area, setArea] = useState(route.name === "note" ? route.workAreaId ?? "" : "");
  const [pinned, setPinned] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(creating);

  useEffect(() => {
    api.employees().then(setEmployees).catch(() => {});
    api.workAreas().then((rows) => setAreas(rows.filter((item) => !item.archived))).catch(() => {});
    if (creating || !id) return;
    let cancel = false;
    api.notes().then((rows) => {
      if (cancel) return;
      const note = rows.find((row) => row.id === id);
      if (!note) { setError(t("state.loadError")); setReady(true); return; }
      setTitle(note.title ?? "");
      setBody(note.body);
      setTag(note.tag ?? "");
      setAgent(note.employeeId ?? "");
      setArea(note.workAreaId ?? "");
      setPinned(note.pinned);
      setReady(true);
    }).catch((err) => { if (!cancel) setError(errorText(err)); });
    return () => { cancel = true; };
  }, [creating, id]);

  async function save(e?: FormEvent) {
    e?.preventDefault();
    if (!body.trim()) { setError(t("validation.noteRequired")); return; }
    const payload = {
      title: title.trim() || null,
      body: body.trim(),
      tag: tag || null,
      employeeId: agent || null,
      workAreaId: area || null,
      pinned,
    };
    try {
      if (creating) await api.createNote(payload);
      else await api.patchNote(id, payload);
      bump();
      back();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function remove(note: Note) {
    try {
      await api.deleteNote(note.id);
      bump();
      toast(t("note.deleted"));
      navigate({ name: "notes" });
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (!ready) return <main className="pad"><p className="muted">{t("common.save")}</p></main>;

  return (
    <form className="pad stack" onSubmit={(e) => void save(e)}>
      <header className="header header-stack" style={{ margin: "0 -16px" }}>
        <button type="button" className="icon-btn" aria-label={t("common.back")} onClick={back}><Icon name="back" /></button>
        <h1 className="nav-title grow">{creating ? t("notes.new") : t("common.edit")}</h1>
        <button type="submit" className="btn ghost inline">{t("common.done")}</button>
      </header>
      <label className="block">
        {t("note.field.title")}
        <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="block">
        {t("note.field.body")}
        <textarea className="textarea" autoFocus value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      <TagAndLinks tag={tag} setTag={setTag} agent={agent} setAgent={setAgent} area={area} setArea={setArea} employees={employees.filter((row) => row.active)} areas={areas} />
      <button type="button" className="btn secondary" onClick={() => setPinned((v) => !v)}>{pinned ? t("note.unpin") : t("note.pin")}</button>
      <FieldError>{error}</FieldError>
      {!creating ? (
        <button type="button" className="btn danger" onClick={() => void remove({ id, title, body, tag: tag || null, employeeId: agent || null, workAreaId: area || null, pinned, createdAt: "", updatedAt: "" })}>{t("note.delete")}</button>
      ) : null}
    </form>
  );
}
