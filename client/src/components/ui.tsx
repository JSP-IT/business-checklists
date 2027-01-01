import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, CheckCircle2, Circle, UserRound, XCircle } from 'lucide-react';
import { ApiError } from '../api/client.ts';
import type { CategoryColor, ChecklistState, ChecklistSummary, ItemState } from '../api/types.ts';
import { en } from '../i18n/en.ts';
import { useI18n, type Translate } from '../i18n/index.tsx';

/** Why the server refused a change, in the person's language; the server's own words when the reason is not known here. */
function conflictMessage(err: ApiError, t: Translate): string {
  const key = `conflict.${err.code}`;
  return key in en ? t(key as keyof typeof en) : err.message;
}

export function errorMessage(err: unknown, t: Translate): string {
  if (err instanceof ApiError) {
    if (err.status === 0) return t('common.networkError');
    if (err.status === 403) return t('common.forbidden');
    if (err.status === 404) return t('common.notFound');
    if (err.status === 400 && err.issues.length) return t('common.fixErrors');
    if (err.status === 409) return conflictMessage(err, t);
  }
  return t('common.error');
}

/** Loads data with loading/error state. `reload` re-runs the loader. */
export function useLoader<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await run();
      if (n === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError(e);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [run]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, setData, error, loading, reload };
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div className="page-header__text">
        <h1>{title}</h1>
        {subtitle && <p className="page-header__subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
    </header>
  );
}

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section className={`card ${className}`} aria-labelledby={title ? id : undefined}>
      {(title || actions) && (
        <div className="card__header">
          {title && <h2 id={id}>{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function EmptyState({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty__icon" aria-hidden="true">{icon}</div>}
      <p>{children}</p>
    </div>
  );
}

export function Loading() {
  const { t } = useI18n();
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden="true" />
      {t('common.loading')}
    </div>
  );
}

/**
 * A link that opens another app in a new tab. The address comes from that app, so only http and https addresses become
 * links; without one only the text is shown.
 */
export function NewTabLink({ url, children }: { url: string | null; children: ReactNode }) {
  const { t } = useI18n();
  if (!url || !/^https?:\/\//i.test(url)) return <>{children}</>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="visually-hidden"> {t('run.sourceNewTab')}</span>
    </a>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'error' | 'success' | 'warning'; children: ReactNode }) {
  return (
    <div className={`notice notice--${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function ErrorNotice({ error }: { error: unknown }) {
  const { t } = useI18n();
  if (!error) return null;
  return <Notice kind="error">{errorMessage(error, t)}</Notice>;
}

interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | undefined;
  optional?: boolean;
  className?: string;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode;
}

/** A labelled form field with hint and error text wired up for assistive technology. */
export function Field({ label, hint, error, optional, className = '', children }: FieldProps) {
  const { t } = useI18n();
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field ${error ? 'field--error' : ''} ${className}`}>
      <label htmlFor={id}>
        {label}
        {optional && <span className="field__optional"> ({t('common.optional')})</span>}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint && (
        <p id={hintId} className="field__hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="field__error">
          {error}
        </p>
      )}
    </div>
  );
}

export function StateBadge({ state }: { state: ChecklistState | ItemState }) {
  const { t } = useI18n();
  const icon =
    state === 'done' || state === 'completed' ? (
      <CheckCircle2 size={14} />
    ) : state === 'overdue' ? (
      <AlertTriangle size={14} />
    ) : state === 'cancelled' || state === 'skipped' ? (
      <XCircle size={14} />
    ) : (
      <Circle size={14} />
    );
  const label = state === 'done' || state === 'pending' || state === 'skipped' ? t(`itemState.${state}`) : t(`state.${state}`);
  return (
    <span className={`badge badge--${state}`}>
      <span aria-hidden="true">{icon}</span>
      {label}
    </span>
  );
}

export function CategoryChip({ name, color }: { name: string | null; color: CategoryColor | null }) {
  const { t } = useI18n();
  return <span className={`chip chip--${color ?? 'none'}`}>{name ?? t('common.uncategorized')}</span>;
}

/** Progress bar with the numbers as text, so it does not rely on colour or the bar alone. */
export function Progress({ done, total, label, overdue = false }: { done: number; total: number; label: string; overdue?: boolean }) {
  const { t } = useI18n();
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <div className={`progress ${overdue ? 'progress--overdue' : ''} ${done === total && total > 0 ? 'progress--complete' : ''}`}>
      <progress className="progress__bar" max={total || 1} value={done} aria-label={label} />
      <span className="progress__text">
        {t('checklist.progress', { done, total })}
        <span className="visually-hidden"> ({pct} %)</span>
      </span>
    </div>
  );
}

/** One line about the due date: "Due today", "Was due 3 Jun" or "Due 12 Jun". */
export function DueText({ c }: { c: Pick<ChecklistSummary, 'dueDate' | 'state' | 'completedAt' | 'completedByName' | 'status'> }) {
  const { t, formatDate } = useI18n();
  if (c.status === 'completed' && c.completedAt) {
    return <span className="due due--done">{t('checklist.completedOn', { date: formatDate(c.completedAt.slice(0, 10)), name: c.completedByName })}</span>;
  }
  if (c.status === 'cancelled' && c.completedAt) {
    return <span className="due">{t('checklist.cancelledOn', { date: formatDate(c.completedAt.slice(0, 10)), name: c.completedByName })}</span>;
  }
  if (c.state === 'overdue') return <span className="due due--overdue">{t('checklist.overdueSince', { date: formatDate(c.dueDate) })}</span>;
  if (c.dueDate === todayIso()) return <span className="due due--today">{t('checklist.dueToday')}</span>;
  return <span className="due">{t('checklist.due', { date: formatDate(c.dueDate) })}</span>;
}

/** A checklist as a large, tappable card with its progress. */
export function ChecklistCard({ c, showAssignee = true }: { c: ChecklistSummary; showAssignee?: boolean }) {
  const { t } = useI18n();
  return (
    <li className={`checklist-card checklist-card--${c.state}`}>
      <Link to={`/checklists/${c.id}`} className="checklist-card__link">
        <span className="checklist-card__top">
          <CategoryChip name={c.categoryName} color={c.categoryColor} />
          <StateBadge state={c.state} />
        </span>
        <span className="checklist-card__title">{c.title}</span>
        <span className="checklist-card__meta">
          <DueText c={c} />
          {showAssignee && (
            <span className="checklist-card__who">
              <UserRound size={14} aria-hidden="true" /> {c.assigneeName ?? t('common.shared')}
            </span>
          )}
        </span>
        <Progress done={c.doneCount} total={c.itemCount} label={t('checklist.progressLabel', { title: c.title })} overdue={c.state === 'overdue'} />
      </Link>
    </li>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const { t } = useI18n();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="pagination" aria-label={t('common.pageOf', { page, pages })}>
      <button type="button" className="button button--small" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t('common.previous')}
      </button>
      <span>{t('common.pageOf', { page, pages })}</span>
      <button type="button" className="button button--small" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {t('common.next')}
      </button>
    </nav>
  );
}

/** Announces short messages (e.g. "Saved") to screen readers and shows them briefly. */
export function useFlash(timeout = 3000): [string, (msg: string) => void] {
  const [msg, setMsg] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = useCallback(
    (m: string) => {
      setMsg(m);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setMsg(''), timeout);
    },
    [timeout],
  );
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return [msg, flash];
}

export function Flash({ message }: { message: string }) {
  return (
    <span className="flash" role="status" aria-live="polite">
      {message && (
        <>
          <CheckCircle2 size={16} aria-hidden="true" /> {message}
        </>
      )}
    </span>
  );
}

/** Today's date in the browser's time zone, YYYY-MM-DD. */
export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
