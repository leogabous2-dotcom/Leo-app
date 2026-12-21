import { useMemo, useState } from "react";
import { api, errorText } from "../api/client";
import type { ResponseTemplate } from "../api/types";
import { useApp } from "../app/context";
import { Icon } from "../components/Icons";
import { EmptyState, SearchField } from "../components/Ui";
import { copyText } from "../lib/clipboard";
import { foldSearch } from "../lib/search";
import { t } from "../strings";

export function RepliesPanel({ templates }: { templates: ResponseTemplate[] }) {
  const { openSheet, bump, toast } = useApp();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const categories = useMemo(() => {
    const set = new Set(templates.map((row) => row.category).filter(Boolean));
    return [...set].sort((a, b) => a.localeCompare(b, "sv"));
  }, [templates]);

  const q = foldSearch(query.trim());
  const visible = templates.filter((row) => {
    if (category && row.category !== category) return false;
    if (!q) return true;
    return foldSearch(`${row.title} ${row.category} ${row.body}`).includes(q);
  });

  async function copy(row: ResponseTemplate) {
    try {
      await copyText(row.body);
      await api.useResponseTemplate(row.id);
      bump();
      setCopiedId(row.id);
      toast(t("replies.copied"));
      window.setTimeout(() => setCopiedId((curr) => (curr === row.id ? null : curr)), 1500);
    } catch (err) {
      toast(errorText(err, t("today.copyFailed")));
    }
  }

  if (templates.length === 0) {
    return (
      <EmptyState
        icon={<Icon name="notes" />}
        title={t("replies.empty.title")}
        body={t("replies.empty.body")}
        action={<button type="button" className="btn primary" onClick={() => openSheet({ kind: "reply" })}>{t("replies.new")}</button>}
      />
    );
  }

  return (
    <>
      <SearchField label={t("replies.search")} value={query} onChange={setQuery} />
      <div className="hscroll">
        <button type="button" className="chip" aria-pressed={category === ""} onClick={() => setCategory("")}>{t("common.all")}</button>
        {categories.map((item) => (
          <button key={item} type="button" className="chip" aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>
        ))}
      </div>
      <button type="button" className="btn secondary" onClick={() => openSheet({ kind: "reply" })}>{t("replies.new")}</button>
      {visible.length === 0 ? (
        <p className="muted">{t("state.noResults", { query })}</p>
      ) : (
        <div className="list">
          {visible.map((row) => (
            <article key={row.id} className="card reply-card">
              <button type="button" className="reply-open" onClick={() => openSheet({ kind: "reply", template: row })}>
                <strong>{row.title}</strong>
                <span className="reply-preview">{row.body}</span>
                <span className="badge accent">{row.category}</span>
              </button>
              <button type="button" className="btn secondary inline" onClick={() => void copy(row)}>
                {copiedId === row.id ? t("replies.copied") : t("replies.copy")}
              </button>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
