import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { t } from "../strings";
import { cx } from "../lib/text";
import type { LoadResult } from "../app/useLoad";
import { Icon } from "./Icons";

export function LoadGate<T>({ load, children }: { load: LoadResult<T>; children: (data: T) => ReactNode }) {
  if (!load.data && load.skeleton) {
    return (
      <div className="pad" aria-hidden="true">
        <div className="skeleton sk-card" />
        <div className="skeleton sk-card" />
        <div className="skeleton sk-card" />
      </div>
    );
  }
  if (!load.data && load.error) {
    return <div className="pad"><ErrorCard message={load.error} onRetry={load.reload} /></div>;
  }
  if (!load.data) return null;
  return (
    <>
      {load.error ? <div className="pad"><ErrorCard message={load.error} onRetry={load.reload} /></div> : null}
      {children(load.data)}
    </>
  );
}

export function ErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="card error-card" role="alert">
      <p style={{ margin: 0 }}>{message || t("state.loadError")}</p>
      <button type="button" className="btn secondary inline" onClick={onRetry}>{t("common.retry")}</button>
    </div>
  );
}

export function EmptyState({ icon, title, body, action, secondary }: {
  icon: ReactNode;
  title: string;
  body?: string;
  action?: ReactNode;
  secondary?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h2 className="sheet-title">{title}</h2>
      {body ? <p className="muted" style={{ margin: 0 }}>{body}</p> : null}
      {action}
      {secondary}
    </div>
  );
}

export function Segmented<T extends string>({ label, value, onChange, options }: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <div className="spread">
      <span>
        <span style={{ fontWeight: 600 }}>{label}</span>
        {hint ? <span className="muted" style={{ display: "block" }}>{hint}</span> : null}
      </span>
      <span className="switch-hit">
        <button type="button" className="switch" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}>
          <i />
        </button>
      </span>
    </div>
  );
}

export function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="search">
      <Icon name="search" size={20} />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} aria-label={label} type="search" />
    </label>
  );
}

export function MonthSwitcher({ label, onPrev, onNext }: { label: string; onPrev: () => void; onNext: () => void }) {
  return (
    <div className="month-switch">
      <button type="button" className="icon-btn" aria-label={t("money.prevMonth")} onClick={onPrev}>‹</button>
      <span className="amount" style={{ fontWeight: 700, minWidth: 92, textAlign: "center" }}>{label}</span>
      <button type="button" className="icon-btn" aria-label={t("money.nextMonth")} onClick={onNext}>›</button>
    </div>
  );
}

export function Sheet({ title, onClose, mode = "sheet", children }: {
  title: string;
  onClose: () => void;
  mode?: "sheet" | "page";
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const restore = useRef<HTMLElement | null>(null);

  useEffect(() => {
    restore.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = ref.current;
    const focusables = () => [...(root?.querySelectorAll<HTMLElement>("button, a, input, select, textarea, [tabindex]:not([tabindex='-1'])") ?? [])]
      .filter((el) => !el.hasAttribute("disabled"));
    const first = focusables()[0];
    first?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key !== "Tab") return;
      const list = focusables();
      if (!list.length) return;
      const head = list[0];
      const tail = list[list.length - 1];
      if (!head || !tail) return;
      if (e.shiftKey && document.activeElement === head) { e.preventDefault(); tail.focus(); }
      else if (!e.shiftKey && document.activeElement === tail) { e.preventDefault(); head.focus(); }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      restore.current?.focus();
    };
  }, [onClose]);

  return (
    <div className={cx("sheet", mode === "page" && "page")} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        className="sheet-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={ref}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {mode === "sheet" ? <div className="handle" aria-hidden="true" /> : null}
        <div className="sheet-head">
          {mode === "page" ? (
            <button type="button" className="btn ghost inline" onClick={onClose}>{t("common.cancel")}</button>
          ) : <span />}
          <h2 id={titleId} className="sheet-title">{title}</h2>
          {mode === "sheet" ? (
            <button type="button" className="icon-btn" onClick={onClose} aria-label={t("common.close")}><Icon name="close" /></button>
          ) : <span className="icon-btn" aria-hidden="true" />}
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

export function SwipeRow({ onDelete, label, children }: { onDelete: () => void; label: string; children: ReactNode }) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; lock?: "x" } | null>(null);
  return (
    <div
      className="swipe"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        start.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s) return;
        const ddx = e.clientX - s.x;
        const ddy = e.clientY - s.y;
        if (!s.lock) {
          if (Math.abs(ddx) < 8 && Math.abs(ddy) < 8) return;
          if (Math.abs(ddy) > Math.abs(ddx)) { start.current = null; return; }
          s.lock = "x";
        }
        setDx(Math.max(-112, Math.min(0, ddx)));
      }}
      onPointerUp={(e) => {
        const s = start.current;
        start.current = null;
        if (!s?.lock) { setDx(0); return; }
        const ddx = e.clientX - s.x;
        if (ddx < -72) onDelete();
        setDx(0);
      }}
      onPointerCancel={() => { start.current = null; setDx(0); }}
    >
      <div className="swipe-bg" aria-hidden="true">{label}</div>
      <div className="swipe-fg" style={{ ["--dx" as string]: `${dx}px` }}>{children}</div>
    </div>
  );
}

export function FieldError({ children }: { children?: string | null }) {
  if (!children) return null;
  return <p className="field-error" role="alert">{children}</p>;
}

export function OfflineBanner({ online }: { online: boolean }) {
  if (online) return null;
  return <div className="banner" role="status">{t("state.offline")}</div>;
}
