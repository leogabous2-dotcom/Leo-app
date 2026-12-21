import { useState } from "react";
import { api, errorText } from "../api/client";
import type { Employee, FollowUp, FollowUpTag, WorkArea } from "../api/types";
import { useApp } from "../app/context";
import { useLoad } from "../app/useLoad";
import { Icon } from "../components/Icons";
import { EmptyState, LoadGate, SearchButton, Segmented } from "../components/Ui";
import { downloadIcs, followUpIcs } from "../lib/ics";
import { caseChip, isFollowUpOverdue, isVipFollowUp } from "../lib/service";
import { formatDay, formatHm, localDate, mondayOf, stockholmToday } from "../lib/time";
import { t } from "../strings";
import { ContactTrendsPanel } from "./Drop3BScreens";
import { IncidentLog } from "./Drop3Screens";
import { followTagLabel } from "./forms";

const TAGS: FollowUpTag[] = ["escalation", "callback", "one_on_one", "handover"];

export function followWhen(item: FollowUp, today: string, now = new Date()): string {
  const date = localDate(new Date(item.remindAt));
  const overdue = isFollowUpOverdue(item, today, now);
  if (item.allDay) {
    if (overdue) return t("task.overdue", { date: formatDay(date) });
    if (date === today) return t("task.dueToday");
    return formatDay(date);
  }
  const clock = t("task.dueTime", { time: formatHm(item.remindAt) });
  if (overdue) return date === today ? `Försenad · ${clock}` : `${t("task.overdue", { date: formatDay(date) })} · ${formatHm(item.remindAt)}`;
  if (date === today) return clock;
  return `${formatDay(date)} · ${clock}`;
}

export function FollowUpCard({ item, employees, areas }: { item: FollowUp; employees: Employee[]; areas: WorkArea[] }) {
  const { bump, toast, openSheet } = useApp();
  const today = stockholmToday();
  const agent = employees.find((row) => row.id === item.employeeId);
  const area = areas.find((row) => row.id === item.workAreaId);
  const done = item.done;

  async function complete() {
    try {
      const result = await api.completeFollowUp(item.id);
      bump();
      toast(result.next ? t("follow.nextScheduled") : t("follow.completed"));
    } catch (err) {
      toast(errorText(err));
    }
  }

  async function snooze(kind: "hour" | "tomorrow_9" | "next_week") {
    try {
      await api.snoozeFollowUp(item.id, kind);
      bump();
    } catch (err) {
      toast(errorText(err));
    }
  }

  function addToCalendar() {
    downloadIcs(`leo-uppfoljning-${item.id.slice(0, 8)}.ics`, followUpIcs(item, employees, areas));
    toast(t("calendar.added"));
  }

  return (
    <article className={item.vip && !done ? "card follow vip" : "card follow"}>
      <div className="spread">
        <button
          type="button"
          className="check"
          aria-checked={done}
          aria-label={t("follow.complete", { title: item.title })}
          onClick={() => { if (!done) void complete(); }}
        >
          <span className="check-box">{done ? <Icon name="check" size={16} /> : null}</span>
        </button>
        <button type="button" className="task-open grow" onClick={() => openSheet({ kind: "followup", followUp: item })}>
          <span className={done ? "task-title done-title" : "task-title"}>{item.title}</span>
          <span className="task-meta">
            {item.vip && !done ? <span className="badge vip-badge">{t("follow.vip")}</span> : null}
            {item.caseId ? <span className="badge">{caseChip(item.caseId)}</span> : null}
            <span>{followWhen(item, today)}</span>
            {item.tag ? <span className="badge">{followTagLabel(item.tag)}</span> : null}
            {agent ? <span>{agent.name}</span> : null}
            {area ? <span>{area.name}</span> : null}
            {item.repeat !== "none" ? <span>{t(`follow.repeat.${item.repeat}`)}</span> : null}
          </span>
        </button>
      </div>
      {!done ? (
        <div className="snooze">
          <button type="button" className="icon-btn" aria-label={t("calendar.add")} onClick={addToCalendar}>
            <Icon name="calendar" />
          </button>
          <button type="button" className="chip" onClick={() => void snooze("hour")}>{t("follow.snoozeHour")}</button>
          <button type="button" className="chip" onClick={() => void snooze("tomorrow_9")}>{t("follow.snoozeTomorrow")}</button>
          <button type="button" className="chip" onClick={() => void snooze("next_week")}>{t("follow.snoozeWeek")}</button>
          <button
            type="button"
            className="chip"
            onClick={() => { void api.patchFollowUp(item.id, { vip: !item.vip }).then(bump).catch((err) => toast(errorText(err))); }}
          >
            {item.vip ? t("follow.unmarkVip") : t("follow.markVip")}
          </button>
        </div>
      ) : null}
    </article>
  );
}

export function FollowUpsScreen() {
  const { epoch, openSearch, route, navigate } = useApp();
  const view = route.name === "followups" && route.view === "incidents" ? "incidents" : route.name === "followups" && route.view === "trends" ? "trends" : "followups";
  const load = useLoad(async () => {
    const [followUps, employees, areas, incidents, trends, counts] = await Promise.all([
      api.followUps(),
      api.employees(),
      api.workAreas(),
      api.incidents(),
      api.contactTrends(),
      api.contactTrendCounts(),
    ]);
    return { followUps, employees, areas, incidents, trends, counts };
  }, [epoch]);
  const [status, setStatus] = useState<"active" | "overdue" | "done">("active");
  const [tag, setTag] = useState<FollowUpTag | "">("");
  const [trendWeek, setTrendWeek] = useState(mondayOf(stockholmToday()));
  const today = stockholmToday();

  return (
    <LoadGate load={load}>
      {({ followUps, employees, areas, incidents, trends, counts }) => {
        const visible = followUps.filter((item) => {
          if (tag && item.tag !== tag) return false;
          if (status === "done") return item.done;
          if (item.done) return false;
          if (status === "overdue") return isFollowUpOverdue(item, today);
          return true;
        }).sort((a, b) => {
          if (status === "done") return (b.completedAt ?? "").localeCompare(a.completedAt ?? "");
          const vip = Number(!isVipFollowUp(a)) - Number(!isVipFollowUp(b));
          if (vip) return vip;
          const over = Number(!isFollowUpOverdue(a, today)) - Number(!isFollowUpOverdue(b, today));
          if (over) return over;
          return a.remindAt.localeCompare(b.remindAt);
        });
        const vipRows = visible.filter((item) => isVipFollowUp(item));
        const overdueRows = visible.filter((item) => !isVipFollowUp(item) && isFollowUpOverdue(item, today));
        const restRows = visible.filter((item) => !isVipFollowUp(item) && !isFollowUpOverdue(item, today));
        return (
          <div className="pad stack">
            <header className="header" style={{ margin: "0 -16px" }}>
              <div>
                <h1 className="title">{t("follow.title")}</h1>
                <p className="muted" style={{ margin: "2px 0 0" }}>{view === "incidents" ? incidents.length : view === "trends" ? trends.filter((row) => !row.archived).length : visible.length}</p>
              </div>
              <SearchButton onClick={openSearch} />
            </header>
            <Segmented
              dense
              triple
              label={t("follow.title")}
              value={view}
              onChange={(next) => navigate({ name: "followups", view: next === "followups" ? undefined : next }, "replace")}
              options={[
                { value: "followups", label: t("follow.segment.followups") },
                { value: "incidents", label: t("follow.segment.incidents") },
                { value: "trends", label: t("follow.segment.trends") },
              ]}
            />
            {view === "incidents" ? <IncidentLog incidents={incidents} areas={areas} focusId={route.name === "followups" ? route.incidentId : undefined} /> : view === "trends" ? (
              <ContactTrendsPanel
                trends={trends}
                counts={counts}
                areas={areas}
                weekStart={trendWeek}
                onWeek={setTrendWeek}
                focusId={route.name === "followups" ? route.trendId : undefined}
              />
            ) : (
            <>
            <Segmented
              dense
              label={t("follow.title")}
              value={status}
              onChange={setStatus}
              options={[
                { value: "active", label: t("follow.filter.active") },
                { value: "overdue", label: t("follow.filter.overdue") },
                { value: "done", label: t("follow.filter.done") },
              ]}
            />
            <div className="wrap">
              <button type="button" className="chip" aria-pressed={tag === ""} onClick={() => setTag("")}>{t("common.all")}</button>
              {TAGS.map((item) => (
                <button key={item} type="button" className="chip" aria-pressed={tag === item} onClick={() => setTag(item)}>{followTagLabel(item)}</button>
              ))}
            </div>
            {visible.length === 0 ? (
              <EmptyState icon={<Icon name="followups" />} title={t("follow.empty")} />
            ) : status === "active" ? (
              <>
                {vipRows.length ? (
                  <>
                    <h2 className="section-label">{t("follow.group.vip")}</h2>
                    <div className="list">{vipRows.map((item) => <FollowUpCard key={item.id} item={item} employees={employees} areas={areas} />)}</div>
                  </>
                ) : null}
                {overdueRows.length ? (
                  <>
                    <h2 className="section-label">{t("follow.group.overdue")}</h2>
                    <div className="list">{overdueRows.map((item) => <FollowUpCard key={item.id} item={item} employees={employees} areas={areas} />)}</div>
                  </>
                ) : null}
                {restRows.length ? (
                  <div className="list">{restRows.map((item) => <FollowUpCard key={item.id} item={item} employees={employees} areas={areas} />)}</div>
                ) : null}
              </>
            ) : (
              <div className="list">
                {visible.map((item) => <FollowUpCard key={item.id} item={item} employees={employees} areas={areas} />)}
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
