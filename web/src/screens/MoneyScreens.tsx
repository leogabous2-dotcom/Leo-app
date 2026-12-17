import { useMemo, useState, type ChangeEvent } from "react";
import { api, errorText, exportLocalBackup, importLocalBackup, isLocalMode } from "../api/client";
import type { Category, Summary, Transaction } from "../api/types";
import { useApp } from "../app/context";
import { useLoad } from "../app/useLoad";
import { Icon } from "../components/Icons";
import { EmptyState, LoadGate, MonthSwitcher, SearchField, SwipeRow } from "../components/Ui";
import { budgetTone, formatSek, formatSignedAmount, percent } from "../lib/money";
import { addMonths, daysLeftInMonth, formatDay, formatMonthLabel, monthEnd, monthLetter, stockholmMonth, stockholmToday } from "../lib/time";
import { svCount, t } from "../strings";

export function MoneyScreen() {
  const { route, navigate, epoch, openSheet } = useApp();
  const month = route.name === "money" ? route.month : stockholmMonth();
  const load = useLoad(async () => {
    const months = Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5));
    const [summaries, categories] = await Promise.all([
      Promise.all(months.map((m) => api.summary(m))),
      api.categories(),
    ]);
    return { summaries, categories, months };
  }, [month, epoch]);

  return (
    <div className="pad">
      <header className={isLocalMode ? "header header-local" : "header"} style={{ margin: "0 -16px" }}>
        <div>
          <h1 className="title">{t("money.title")}</h1>
          <p className="private"><Icon name="lock" size={16} /> {t("money.private")}</p>
        </div>
        <MonthSwitcher
          label={formatMonthLabel(month)}
          onPrev={() => navigate({ name: "money", month: addMonths(month, -1) }, "replace")}
          onNext={() => navigate({ name: "money", month: addMonths(month, 1) }, "replace")}
        />
        {isLocalMode ? <p className="local-note">{t("backup.localNote")}</p> : null}
      </header>
      <LoadGate load={load}>
        {({ summaries, categories }) => {
          const summary = summaries[summaries.length - 1];
          if (!summary) return null;
          if (summary.expenses === 0 && summary.income === 0) {
            return (
              <EmptyState
                icon={<Icon name="money" />}
                title={t("money.empty.title")}
                body={t("money.empty.body")}
                action={<button type="button" className="btn primary" onClick={() => openSheet({ kind: "expense" })}>{t("money.addExpense")}</button>}
                secondary={<button type="button" className="btn ghost" onClick={() => navigate({ name: "budgets", month })}>{t("money.empty.setupBudgets")}</button>}
              />
            );
          }
          return <Overview summary={summary} summaries={summaries} categories={categories} month={month} />;
        }}
      </LoadGate>
      {isLocalMode ? <BackupCard /> : null}
    </div>
  );
}

function BackupCard() {
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  async function onExport() {
    setError(null);
    try {
      const json = await exportLocalBackup();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `leo-sakerhetskopia-${stockholmToday()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(errorText(err, t("backup.exportFailed")));
    }
  }

  function onImport(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      void importLocalBackup(String(reader.result ?? "")).then(() => {
        window.location.reload();
      }).catch((err: unknown) => {
        setConfirming(false);
        setError(errorText(err, t("backup.invalid")));
      });
    };
    reader.onerror = () => {
      setConfirming(false);
      setError(t("backup.invalid"));
    };
    reader.readAsText(file);
  }

  return (
    <section className="card backup-card" aria-labelledby="backup-title">
      <h2 id="backup-title" className="section-label">{t("backup.title")}</h2>
      {confirming ? <p className="backup-confirm">{t("backup.confirm")}</p> : null}
      <div className="backup-actions">
        {confirming ? (
          <>
            <label className="btn secondary">
              {t("backup.import")}
              <input type="file" accept="application/json,.json" hidden onChange={onImport} />
            </label>
            <button type="button" className="btn ghost" onClick={() => setConfirming(false)}>{t("common.cancel")}</button>
          </>
        ) : (
          <>
            <button type="button" className="btn secondary" onClick={() => void onExport()}>{t("backup.export")}</button>
            <button type="button" className="btn secondary" onClick={() => { setError(null); setConfirming(true); }}>{t("backup.import")}</button>
          </>
        )}
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </section>
  );
}

function Overview({ summary, summaries, categories, month }: { summary: Summary; summaries: Summary[]; categories: Category[]; month: string }) {
  const { navigate } = useApp();
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const limited = summary.byCategory.filter((row) => row.limit != null);
  const totalLimit = limited.reduce((sum, row) => sum + (row.limit ?? 0), 0);
  const budgetedSpent = limited.reduce((sum, row) => sum + row.spent, 0);
  const remaining = totalLimit - budgetedSpent;
  const today = stockholmToday();
  const maxTrend = Math.max(...summaries.map((s) => s.expenses), 1);
  const bars = summary.byCategory
    .filter((row) => row.spent > 0 || row.limit != null)
    .slice()
    .sort((a, b) => b.spent - a.spent);
  const maxBar = Math.max(...bars.map((row) => row.spent), 1);
  const budgets = limited.slice().sort((a, b) => {
    const ar = a.limit ? a.spent / a.limit : 0;
    const br = b.limit ? b.spent / b.limit : 0;
    return br - ar;
  }).slice(0, 4);

  return (
    <div className="stack">
      <section className="card">
        <p className="muted" style={{ margin: 0 }}>{t("money.leftToSpend", { month: formatMonthLabel(month) })}</p>
        <p className="amount amount-xl" style={{ margin: "4px 0" }}>{totalLimit > 0 ? formatSek(remaining) : t("money.noBudget")}</p>
        {totalLimit > 0 ? (
          <Progress spent={budgetedSpent} limit={totalLimit} />
        ) : null}
        <p className="muted">{t("money.spent", { amount: formatSek(summary.expenses) })} · {t("money.budget", { amount: formatSek(totalLimit) })}</p>
        <p className="muted" style={{ margin: 0 }}>{t("money.income", { amount: formatSek(summary.income) })} · {svCount(daysLeftInMonth(month, today), "dag kvar", "dagar kvar")}</p>
        <h2 className="section-label">{t("money.trend")}</h2>
        <div className="trend" role="img" aria-label={t("money.trend")}>
          {summaries.map((s) => (
            <div key={s.month} className={s.month === month ? "trend-col current" : "trend-col"}>
              <div className="trend-bar" style={{ height: `${Math.max(4, (s.expenses / maxTrend) * 64)}px` }} />
              <span className="trend-label">{monthLetter(s.month)}</span>
              <span className="sr-only">{formatMonthLabel(s.month)} {formatSek(s.expenses)}</span>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="spread">
          <h2 className="section-label" style={{ margin: 0 }}>{t("money.budgets")}</h2>
          <button type="button" className="btn ghost inline" onClick={() => navigate({ name: "budgets", month })}>{t("money.manage")}</button>
        </div>
        <div className="list" style={{ marginTop: 8 }}>
          {budgets.map((row) => {
            const name = row.categoryId ? names.get(row.categoryId) ?? t("money.uncategorized") : t("money.uncategorized");
            return <BudgetLine key={row.categoryId ?? "none"} name={name} spent={row.spent} limit={row.limit} />;
          })}
        </div>
      </section>

      <section className="card">
        <div className="spread">
          <h2 className="section-label" style={{ margin: 0 }}>{t("money.byCategory")}</h2>
          <button type="button" className="btn ghost inline nowrap" onClick={() => navigate({ name: "transactions", month })}>{t("money.transactionsLink")}</button>
        </div>
        <div className="stack" style={{ marginTop: 8 }}>
          {bars.map((row) => {
            const name = row.categoryId ? names.get(row.categoryId) ?? t("money.uncategorized") : t("money.uncategorized");
            const tone = row.limit == null ? "neutral" : budgetTone(row.spent, row.limit);
            return (
              <div key={row.categoryId ?? "none"}>
                <div className="spread"><span>{name}</span><span className="amount">{formatSek(row.spent)}</span></div>
                <div className={`progress ${tone === "ok" && row.limit != null ? "" : tone}`} role="img" aria-label={`${name} ${formatSek(row.spent)}`}>
                  <span style={{ width: `${Math.min(100, (row.spent / maxBar) * 100)}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function Progress({ spent, limit }: { spent: number; limit: number }) {
  const tone = budgetTone(spent, limit);
  const pct = percent(spent, limit);
  const status = tone === "over" ? t("budget.over", { amount: formatSek(spent - limit) }) : tone === "near" ? t("budget.nearLimit", { pct }) : t("budget.status.ok");
  return (
    <div>
      <div
        className={`progress ${tone}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(spent, limit)}
        aria-valuetext={t("budget.progressA11y", { spent: formatSek(spent), limit: formatSek(limit), status })}
      >
        <span style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      {tone !== "ok" ? <p className="tiny" style={{ margin: "6px 0 0" }}>{status}</p> : null}
    </div>
  );
}

function BudgetLine({ name, spent, limit, bare = false }: { name: string; spent: number; limit: number | null; bare?: boolean }) {
  if (limit == null) return null;
  const body = (
    <>
      <div className="spread"><strong>{name}</strong><span className="amount">{formatSek(spent)} / {formatSek(limit)}</span></div>
      <Progress spent={spent} limit={limit} />
    </>
  );
  return bare ? body : <div className="card">{body}</div>;
}

export function BudgetsScreen() {
  const { route, navigate, back, epoch, openSheet } = useApp();
  const month = route.name === "budgets" ? route.month : stockholmMonth();
  const load = useLoad(async () => {
    const [summary, categories] = await Promise.all([api.summary(month), api.categories()]);
    return { summary, categories };
  }, [month, epoch]);
  return (
    <div className="pad">
      <header className="header header-stack" style={{ margin: "0 -16px" }}>
        <button type="button" className="icon-btn" aria-label={t("common.back")} onClick={back}><Icon name="back" /></button>
        <h1 className="nav-title">{t("budgets.title", { month: formatMonthLabel(month).replace(/ \d{4}$/, "") })}</h1>
        <span className="icon-btn" aria-hidden="true" />
      </header>
      <MonthSwitcher
        label={formatMonthLabel(month)}
        onPrev={() => navigate({ name: "budgets", month: addMonths(month, -1) }, "replace")}
        onNext={() => navigate({ name: "budgets", month: addMonths(month, 1) }, "replace")}
      />
      <LoadGate load={load}>
        {({ summary, categories }) => {
          const byId = new Map(summary.byCategory.map((row) => [row.categoryId, row]));
          const expense = categories.filter((c) => c.kind === "expense" && (!c.archived || (byId.get(c.id)?.spent ?? 0) > 0 || byId.get(c.id)?.limit != null));
          const withLimit = expense.filter((c) => byId.get(c.id)?.limit != null);
          const noLimit = expense.filter((c) => byId.get(c.id)?.limit == null);
          const total = withLimit.reduce((sum, c) => sum + (byId.get(c.id)?.limit ?? 0), 0);
          const spent = withLimit.reduce((sum, c) => sum + (byId.get(c.id)?.spent ?? 0), 0);
          return (
            <div className="stack" style={{ marginTop: 12 }}>
              <section className="card">
                <p className="muted" style={{ margin: 0 }}>{t("budgets.total")}</p>
                <p className="amount amount-lg" style={{ margin: "4px 0" }}>{formatSek(total)}</p>
                <p className="muted" style={{ margin: 0 }}>{t("budgets.spent", { amount: formatSek(spent) })}</p>
              </section>
              {withLimit.length ? <h2 className="section-label">{t("budgets.withLimit")}</h2> : null}
              {withLimit.map((c) => {
                const row = byId.get(c.id);
                return (
                  <button key={c.id} type="button" className="card" style={{ textAlign: "left", width: "100%" }} onClick={() => openSheet({ kind: "budget", categoryId: c.id, categoryName: c.name, month, limitMinor: row?.limit ?? null })}>
                    <BudgetLine bare name={c.name} spent={row?.spent ?? 0} limit={row?.limit ?? 0} />
                  </button>
                );
              })}
              {noLimit.length ? <h2 className="section-label">{t("budgets.noLimit")}</h2> : null}
              {noLimit.map((c) => (
                <div key={c.id} className="spread card">
                  <span>
                    <strong>{c.name}</strong>
                    <span className="muted" style={{ display: "block" }}>{t("budgets.spentThisMonth", { amount: formatSek(byId.get(c.id)?.spent ?? 0) })}</span>
                  </span>
                  <button type="button" className="btn secondary inline" onClick={() => openSheet({ kind: "budget", categoryId: c.id, categoryName: c.name, month, limitMinor: null })}>{t("budgets.setLimit")}</button>
                </div>
              ))}
              <button type="button" className="btn secondary" onClick={() => navigate({ name: "categories", month })}>{t("budgets.editCategories")}</button>
            </div>
          );
        }}
      </LoadGate>
    </div>
  );
}

export function CategoriesScreen() {
  const { back, epoch, bump } = useApp();
  const load = useLoad(() => api.categories(), [epoch]);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"expense" | "income">("expense");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="pad">
      <header className="header header-stack" style={{ margin: "0 -16px" }}>
        <button type="button" className="icon-btn" aria-label={t("common.back")} onClick={back}><Icon name="back" /></button>
        <h1 className="nav-title">{t("categories.title")}</h1>
        <span className="icon-btn" />
      </header>
      <p className="muted">{t("categories.hint")}</p>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) { setError(t("validation.nameRequired")); return; }
        try {
          await api.createCategory({ name: name.trim(), kind });
          setName("");
          bump();
        } catch (err) { setError(errorText(err)); }
      }}>
        <input className="field" aria-label={t("categories.add")} value={name} onChange={(e) => setName(e.target.value)} />
        <div className="wrap">
          <button type="button" className="chip" aria-pressed={kind === "expense"} onClick={() => setKind("expense")}>{t("categories.expense")}</button>
          <button type="button" className="chip" aria-pressed={kind === "income"} onClick={() => setKind("income")}>{t("categories.income")}</button>
        </div>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
        <button className="btn primary" type="submit">{t("categories.add")}</button>
      </form>
      <LoadGate load={load}>
        {(items) => (
          <div className="stack" style={{ marginTop: 16 }}>
            <CategoryGroup title={t("categories.expense")} items={items.filter((c) => c.kind === "expense")} />
            <CategoryGroup title={t("categories.income")} items={items.filter((c) => c.kind === "income")} />
          </div>
        )}
      </LoadGate>
    </div>
  );
}

function CategoryGroup({ title, items }: { title: string; items: Category[] }) {
  const { bump, toast } = useApp();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  if (!items.length) return null;
  return (
    <section>
      <h2 className="section-label">{title}</h2>
      <div className="list">
        {items.map((c) => (
          <div key={c.id} className="card spread">
            {editing === c.id ? (
              <input className="field" value={draft} aria-label={t("categories.rename")} onChange={(e) => setDraft(e.target.value)} />
            ) : (
              <span>{c.name}{c.archived ? <span className="badge">{t("categories.archived")}</span> : null}</span>
            )}
            <span className="row">
              {editing === c.id ? (
                <button type="button" className="btn secondary inline" onClick={async () => {
                  try { await api.patchCategory(c.id, { name: draft.trim() }); setEditing(null); bump(); }
                  catch (err) { toast(errorText(err)); }
                }}>{t("common.save")}</button>
              ) : (
                <button type="button" className="btn ghost inline" onClick={() => { setEditing(c.id); setDraft(c.name); }}>{t("categories.rename")}</button>
              )}
              <button type="button" className="btn ghost inline" onClick={async () => {
                try { await api.patchCategory(c.id, { archived: !c.archived }); bump(); }
                catch (err) { toast(errorText(err)); }
              }}>{c.archived ? t("categories.restore") : t("categories.archive")}</button>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function TransactionsScreen() {
  const { route, back, navigate, epoch, bump, toast, openSheet } = useApp();
  const month = route.name === "transactions" ? route.month : stockholmMonth();
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const load = useLoad(async () => {
    const [transactions, categories] = await Promise.all([
      api.transactions({ from: `${month}-01`, to: monthEnd(month), ...(categoryId ? { categoryId } : {}) }),
      api.categories(),
    ]);
    return { transactions, categories };
  }, [month, categoryId, epoch]);
  const names = useMemo(() => new Map((load.data?.categories ?? []).map((c) => [c.id, c.name])), [load.data]);

  return (
    <div className="pad">
      <header className="header header-stack" style={{ margin: "0 -16px" }}>
        <button type="button" className="icon-btn" aria-label={t("common.back")} onClick={back}><Icon name="back" /></button>
        <h1 className="nav-title">{t("transactions.title")}</h1>
        <span className="icon-btn" />
      </header>
      <MonthSwitcher
        label={formatMonthLabel(month)}
        onPrev={() => navigate({ name: "transactions", month: addMonths(month, -1) }, "replace")}
        onNext={() => navigate({ name: "transactions", month: addMonths(month, 1) }, "replace")}
      />
      <div className="stack" style={{ marginTop: 12 }}>
        <SearchField label={t("transactions.search")} value={query} onChange={setQuery} />
        <label className="block">
          {t("transactions.allCategories")}
          <select className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">{t("transactions.allCategories")}</option>
            {(load.data?.categories ?? []).filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <button type="button" className="card dashed" style={{ textAlign: "left" }} onClick={() => toast(t("transactions.import.laterToast"))}>
          <strong>{t("transactions.import.title")}</strong>
          <span className="badge" style={{ marginLeft: 8 }}>{t("common.later")}</span>
          <p className="muted" style={{ margin: "6px 0 0" }}>{t("transactions.import.body")}</p>
        </button>
      </div>
      <LoadGate load={load}>
        {({ transactions }) => {
          const q = query.trim().toLocaleLowerCase("sv");
          const rows = transactions.filter((tx) => {
            if (!q) return true;
            const name = tx.categoryId ? names.get(tx.categoryId) ?? "" : "";
            return `${tx.description ?? ""} ${name} ${formatSek(tx.amountMinor)}`.toLocaleLowerCase("sv").includes(q);
          });
          if (!rows.length) return <p className="muted">{q ? t("state.noResults", { query }) : t("transactions.empty", { month: formatMonthLabel(month) })}</p>;
          const groups = new Map<string, Transaction[]>();
          for (const tx of rows) {
            const list = groups.get(tx.occurredOn) ?? [];
            list.push(tx);
            groups.set(tx.occurredOn, list);
          }
          return (
            <div>
              {[...groups.entries()].map(([day, list]) => (
                <section key={day}>
                  <h2 className="section-label">{formatDay(day)}</h2>
                  <div className="list">
                    {list.map((tx) => (
                      <SwipeRow key={tx.id} label={t("common.delete")} onDelete={() => removeTx(tx, bump, toast)}>
                        <button type="button" className="tx" onClick={() => openSheet({ kind: "expense", transaction: tx })}>
                          <span className="initial-tile">{(tx.categoryId ? names.get(tx.categoryId) : "?" )?.charAt(0) ?? "?"}</span>
                          <span>
                            <strong>{tx.description || (tx.categoryId ? names.get(tx.categoryId) : t("money.uncategorized"))}</strong>
                            <span className="muted" style={{ display: "block" }}>
                              {tx.categoryId ? names.get(tx.categoryId) : t("money.uncategorized")} · <span className="badge">{sourceLabel(tx.source)}</span>
                            </span>
                          </span>
                          <span className={tx.kind === "income" ? "tx-amount income" : "tx-amount"}>{formatSignedAmount(tx.kind, tx.amountMinor)}</span>
                        </button>
                      </SwipeRow>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          );
        }}
      </LoadGate>
    </div>
  );
}

function sourceLabel(source: string): string {
  if (source === "csv") return t("transactions.source.csv");
  if (source === "bank") return t("transactions.source.bank");
  return t("transactions.source.manual");
}

async function removeTx(tx: Transaction, bump: () => void, toast: (m: string, u?: () => void) => void) {
  try {
    await api.deleteTransaction(tx.id);
    bump();
    toast(t("common.delete"), async () => {
      await api.createTransaction({
        kind: tx.kind, amountMinor: tx.amountMinor, occurredOn: tx.occurredOn, categoryId: tx.categoryId, description: tx.description,
      });
      bump();
    });
  } catch (err) { toast(errorText(err)); }
}
