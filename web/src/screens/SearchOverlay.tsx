import { useEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "../api/client";
import type { CoachingSession, ContactTrend, Employee, EscalationContact, FollowUp, Incident, Note, QuickCapture, ResponseTemplate, Task, WorkArea } from "../api/types";
import { useApp } from "../app/context";
import { copyText } from "../lib/clipboard";
import { searchApp, type SearchHit } from "../lib/search";
import { mondayOf, stockholmToday } from "../lib/time";
import { t } from "../strings";

export function SearchOverlay({ onClose }: { onClose: () => void }) {
  const { navigate, openSheet, toast, bump } = useApp();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [data, setData] = useState<{
    employees: Employee[];
    followUps: FollowUp[];
    incidents: Incident[];
    tasks: Task[];
    notes: Note[];
    coachingSessions: CoachingSession[];
    templates: ResponseTemplate[];
    areas: WorkArea[];
    quickCaptures: QuickCapture[];
    contactTrends: ContactTrend[];
    escalationContacts: EscalationContact[];
  } | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    Promise.all([
      api.employees(),
      api.followUps(),
      api.incidents(),
      api.tasks(),
      api.notes(),
      api.coachingSessions(),
      api.responseTemplates(),
      api.workAreas(),
      api.quickCaptures(),
      api.contactTrends(),
      api.escalationContacts(),
    ]).then(([employees, followUps, incidents, tasks, notes, coachingSessions, templates, areas, quickCaptures, contactTrends, escalationContacts]) => {
      setData({ employees, followUps, incidents, tasks, notes, coachingSessions, templates, areas, quickCaptures, contactTrends, escalationContacts });
    }).catch((err) => toast(errorText(err, t("state.loadError"))));
  }, [toast]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const groups = useMemo(() => (data ? searchApp(debounced, data) : []), [data, debounced]);
  const typed = debounced.trim();

  async function openHit(hit: SearchHit) {
    if (!data) return;
    if (hit.group === "employees") {
      onClose();
      navigate({ name: "employee", id: hit.id });
      return;
    }
    if (hit.group === "incidents") {
      onClose();
      navigate({ name: "followups", view: "incidents", incidentId: hit.id });
      return;
    }
    if (hit.group === "followUps") {
      const followUp = data.followUps.find((row) => row.id === hit.id);
      onClose();
      navigate({ name: "followups" });
      if (followUp) openSheet({ kind: "followup", followUp });
      return;
    }
    if (hit.group === "tasks") {
      const task = data.tasks.find((row) => row.id === hit.id);
      onClose();
      navigate({ name: "today", date: stockholmToday() });
      if (task) openSheet({ kind: "task", task });
      return;
    }
    if (hit.group === "notes") {
      onClose();
      navigate({ name: "note", id: hit.id });
      return;
    }
    if (hit.group === "coaching") {
      const session = data.coachingSessions.find((row) => row.id === hit.id);
      onClose();
      if (session) {
        navigate({ name: "employee", id: session.employeeId });
        openSheet({ kind: "qa", employeeId: session.employeeId, session });
      }
      return;
    }
    if (hit.group === "inbox") {
      onClose();
      navigate({ name: "today", date: stockholmToday() });
      openSheet({ kind: "inbox" });
      return;
    }
    if (hit.group === "trends") {
      onClose();
      navigate({ name: "followups", view: "trends", trendId: hit.id });
      return;
    }
    if (hit.group === "contacts") {
      onClose();
      navigate({ name: "notes", view: "contacts", contactId: hit.id });
      return;
    }
    if (hit.group === "templates") {
      const template = data.templates.find((row) => row.id === hit.id);
      if (!template) return;
      try {
        await copyText(template.body);
        await api.useResponseTemplate(template.id);
        bump();
        toast(t("replies.copied"));
      } catch (err) {
        toast(errorText(err, t("today.copyFailed")));
      }
      onClose();
      navigate({ name: "notes", view: "replies" });
      return;
    }
    onClose();
    navigate({ name: "team", view: "areas", monday: mondayOf(stockholmToday()) });
  }

  return (
    <div className="search-overlay" role="dialog" aria-modal="true" aria-label={t("search.open")}>
      <div className="search-overlay-bar">
        <label className="search grow">
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("search.placeholder")}
            aria-label={t("search.placeholder")}
            type="search"
            autoFocus
          />
        </label>
        <button type="button" className="btn ghost inline" onClick={onClose}>{t("common.cancel")}</button>
      </div>
      <div className="search-overlay-body">
        {!typed ? <p className="muted search-empty">{t("search.idle")}</p> : null}
        {typed && groups.length === 0 ? <p className="muted search-empty">{t("search.none", { q: typed })}</p> : null}
        {groups.map((group) => (
          <section key={group.id}>
            <h2 className="section-label">{group.label}</h2>
            <div className="list">
              {group.hits.map((hit) => (
                <button key={`${hit.group}-${hit.id}`} type="button" className="card search-hit" onClick={() => void openHit(hit)}>
                  <strong>{hit.title}</strong>
                  {hit.subtitle ? <span className="muted search-hit-sub">{hit.subtitle}</span> : null}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
