import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Check, ChevronDown, Download, ExternalLink, MessageSquare, PencilLine, RotateCcw, Trash2, XCircle } from 'lucide-react';
import { api, fieldErrors } from '../api/client.ts';
import type { ChecklistDetail, ChecklistItem, ChecklistSource, Comment, DirectoryUser, Locale } from '../api/types.ts';
import { suiteAppName } from '../i18n/app-names.ts';
import { useI18n } from '../i18n/index.tsx';
import { Card, CategoryChip, DueText, EmptyState, ErrorNotice, Field, Flash, Loading, NewTabLink, Notice, Progress, StateBadge, useFlash, useLoader } from '../components/ui.tsx';

function ItemRow({ item, canWork, sourceApp, onChange }: { item: ChecklistItem; canWork: boolean; sourceApp: string | null; onChange: (patch: { done?: boolean; note?: string }) => Promise<void> }) {
  const { t, locale, formatTime, formatDate } = useI18n();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(item.note);
  const [busy, setBusy] = useState(false);
  const checkboxId = `item-${item.id}`;

  const toggle = async () => {
    setBusy(true);
    try {
      await onChange({ done: !item.done });
    } finally {
      setBusy(false);
    }
  };

  const saveNote = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onChange({ note });
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={`check-item check-item--${item.state}`}>
      <div className="check-item__main">
        <input
          id={checkboxId}
          type="checkbox"
          className="check-item__box"
          checked={item.done}
          disabled={!canWork || busy}
          onChange={() => void toggle()}
          aria-label={t('run.markDone', { title: item.title })}
          aria-describedby={`${checkboxId}-meta`}
        />
        <div className="check-item__body">
          <label htmlFor={checkboxId} className="check-item__title">
            {item.title}
          </label>
          <div id={`${checkboxId}-meta`} className="check-item__meta">
            {!item.required && <span className="tag">{t('run.optional')}</span>}
            {sourceApp && <span className="tag">{t('run.source', { app: suiteAppName(sourceApp, locale) })}</span>}
            {item.done && item.doneAt ? (
              <span>
                <Check size={14} aria-hidden="true" /> {t('run.doneBy', { name: item.doneByName, time: `${formatDate(item.doneAt.slice(0, 10))} ${formatTime(item.doneAt)}` })}
              </span>
            ) : (
              item.state !== 'pending' && <StateBadge state={item.state} />
            )}
          </div>
          {item.instructions && (
            <details className="check-item__instructions">
              <summary>
                <ChevronDown size={14} aria-hidden="true" /> {t('run.instructions')}
                <span className="visually-hidden">: {item.title}</span>
              </summary>
              <p>{item.instructions}</p>
            </details>
          )}
          {item.sourceUrl && item.sourceApp && (
            <p className="check-item__source">
              <ExternalLink size={14} aria-hidden="true" /> <NewTabLink url={item.sourceUrl}>{t('run.sourceOpen', { app: suiteAppName(item.sourceApp, locale) })}</NewTabLink>
            </p>
          )}
          {item.note && !editing && (
            <p className="check-item__note">
              <MessageSquare size={14} aria-hidden="true" /> {item.note}
            </p>
          )}
          {editing && (
            <form className="check-item__note-form" onSubmit={saveNote}>
              <label htmlFor={`${checkboxId}-note`} className="visually-hidden">
                {t('run.noteFor', { title: item.title })}
              </label>
              <textarea id={`${checkboxId}-note`} rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
              <div className="row-tools">
                <button type="submit" className="button button--small button--primary" disabled={busy}>
                  {t('run.saveNote')}
                </button>
                <button
                  type="button"
                  className="button button--small button--ghost"
                  onClick={() => {
                    setNote(item.note);
                    setEditing(false);
                  }}
                >
                  {t('common.cancel')}
                </button>
              </div>
            </form>
          )}
        </div>
        {canWork && !editing && (
          <button type="button" className="icon-button" onClick={() => setEditing(true)} aria-label={`${item.note ? t('run.editNote') : t('run.addNote')}: ${item.title}`} title={item.note ? t('run.editNote') : t('run.addNote')}>
            <PencilLine size={18} />
          </button>
        )}
      </div>
    </li>
  );
}

/**
 * Where a checklist came from, e.g. "From Meeting Minutes: Weekly meeting", linked to it in a new tab. The address
 * comes from another app, so only http and https addresses become links.
 */
function SourceLine({ source }: { source: ChecklistSource }) {
  const { t, locale } = useI18n();
  const from = t('run.source', { app: suiteAppName(source.app, locale, source.appName) });
  const link = (text: string) => <NewTabLink url={source.url}>{text}</NewTabLink>;
  return (
    <p className="run-header__source">
      <ExternalLink size={14} aria-hidden="true" />
      <span>
        {source.title ? (
          <>
            {from}: {link(source.title)}
          </>
        ) : (
          link(from)
        )}
      </span>
    </p>
  );
}

function ManageCard({ c, onSaved }: { c: ChecklistDetail; onSaved: (c: ChecklistDetail) => void }) {
  const { t } = useI18n();
  const { data: users } = useLoader(() => api.get<DirectoryUser[]>('/api/users/directory'), []);
  const [form, setForm] = useState({ title: c.title, dueDate: c.dueDate, assigneeId: c.assigneeId === null ? '' : String(c.assigneeId) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash();

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setErrors({});
    try {
      onSaved(
        await api.patch<ChecklistDetail>(`/api/checklists/${c.id}`, {
          title: form.title,
          dueDate: form.dueDate,
          assigneeId: form.assigneeId ? Number(form.assigneeId) : null,
        }),
      );
      setFlash(t('common.saved'));
    } catch (err) {
      setError(err);
      setErrors(fieldErrors(err));
    }
  };

  return (
    <Card title={t('run.editDetails')}>
      <ErrorNotice error={error} />
      <form onSubmit={save} noValidate>
        <Field label={t('template.name')} error={errors.title}>
          {(p) => <input {...p} required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />}
        </Field>
        <Field label={t('newChecklist.dueDate')} error={errors.dueDate}>
          {(p) => <input {...p} type="date" required value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />}
        </Field>
        <Field label={t('newChecklist.assignee')} error={errors.assigneeId}>
          {(p) => (
            <select {...p} value={form.assigneeId} onChange={(e) => setForm({ ...form, assigneeId: e.target.value })}>
              <option value="">{t('newChecklist.sharedOption')}</option>
              {(users ?? []).map((u) => (
                <option key={u.id} value={String(u.id)}>
                  {u.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="form-actions">
          <Flash message={flash} />
          <button type="submit" className="button button--primary">
            {t('common.save')}
          </button>
        </div>
      </form>
    </Card>
  );
}

export function ChecklistPage() {
  const { id } = useParams();
  const { t, locale, formatDate, formatDateTime } = useI18n();
  const navigate = useNavigate();
  const { data: c, setData, error: loadError, loading } = useLoader(() => api.get<ChecklistDetail>(`/api/checklists/${id}`), [id]);
  const [error, setError] = useState<unknown>(null);
  const [completionNote, setCompletionNote] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelNote, setCancelNote] = useState('');
  const [comment, setComment] = useState('');
  const [chosenExportLang, setExportLang] = useState<Locale | null>(null);
  const exportLang = chosenExportLang ?? locale;
  const [flash, setFlash] = useFlash();

  if (loading && !c) return <Loading />;
  if (!c) return <ErrorNotice error={loadError} />;

  const run = async (fn: () => Promise<ChecklistDetail | void>) => {
    setError(null);
    try {
      const next = await fn();
      if (next) setData(next);
    } catch (err) {
      setError(err);
    }
  };

  const requiredLeft = c.requiredCount - c.requiredDoneCount;
  const { canWork, canManage, canDelete } = c.permissions;

  const postComment = async (e: FormEvent) => {
    e.preventDefault();
    await run(async () => {
      const added = await api.post<Comment>(`/api/checklists/${c.id}/comments`, { body: comment });
      setComment('');
      return { ...c, comments: [...c.comments, added] };
    });
  };

  return (
    <>
      <nav className="breadcrumb" aria-label={t('common.back')}>
        <Link to="/checklists">{t('nav.checklists')}</Link>
      </nav>
      <header className="run-header">
        <div className="run-header__chips">
          <CategoryChip name={c.categoryName} color={c.categoryColor} />
          <StateBadge state={c.state} />
        </div>
        <h1>{c.title}</h1>
        {c.description && <p className="run-header__description preserve-lines">{c.description}</p>}
        {c.source && <SourceLine source={c.source} />}
        <div className="run-header__facts">
          <DueText c={c} />
          <span>
            {t('checklist.assignee')}: <strong>{c.assigneeName ?? t('common.shared')}</strong>
          </span>
        </div>
        <Progress done={c.doneCount} total={c.itemCount} label={t('checklist.progressLabel', { title: c.title })} overdue={c.state === 'overdue'} />
      </header>

      <ErrorNotice error={error} />
      {c.status === 'open' && !canWork && <Notice kind="info">{t('run.readOnly')}</Notice>}
      {c.status === 'completed' && c.completedAt && (
        <Notice kind="success">{t('run.closedCompleted', { date: formatDateTime(c.completedAt), name: c.completedByName })}</Notice>
      )}
      {c.status === 'cancelled' && c.completedAt && (
        <Notice kind="warning">{t('run.closedCancelled', { date: formatDateTime(c.completedAt), name: c.completedByName })}</Notice>
      )}

      <div className="run-grid">
        <div className="run-grid__main">
          <Card title={t('run.items')}>
            <ul className="check-items">
              {c.items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  canWork={canWork}
                  // Told on the item when the whole checklist does not come from the same app.
                  sourceApp={item.sourceApp !== c.source?.app ? item.sourceApp : null}
                  onChange={(patch) => run(() => api.patch<ChecklistDetail>(`/api/checklists/${c.id}/items/${item.id}`, patch))}
                />
              ))}
            </ul>
          </Card>

          {canWork && (
            <Card title={t('run.finish')} className={requiredLeft === 0 ? 'card--ready' : ''}>
              <p role="status">{requiredLeft === 0 ? t('run.finishReady') : t('run.requiredLeft', { count: requiredLeft })}</p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    const done = await api.post<ChecklistDetail>(`/api/checklists/${c.id}/complete`, { note: completionNote });
                    setFlash(t('run.completed'));
                    return done;
                  });
                }}
              >
                <Field label={t('run.completionNote')} optional>
                  {(p) => <textarea {...p} rows={2} maxLength={2000} value={completionNote} onChange={(e) => setCompletionNote(e.target.value)} />}
                </Field>
                <div className="form-actions">
                  <button type="submit" className="button button--primary button--large" disabled={requiredLeft > 0}>
                    <Check size={18} aria-hidden="true" /> {t('run.complete')}
                  </button>
                </div>
              </form>
            </Card>
          )}
          <Flash message={flash} />

          {c.completionNote && (
            <Card title={t('run.completionNote')}>
              <p className="preserve-lines">{c.completionNote}</p>
            </Card>
          )}

          <Card title={t('run.comments')}>
            {c.comments.length === 0 ? (
              <EmptyState>{t('run.commentsEmpty')}</EmptyState>
            ) : (
              <ul className="comments">
                {c.comments.map((cm) => (
                  <li key={cm.id}>
                    <p className="comments__meta">
                      <strong>{cm.authorName}</strong> · <time dateTime={cm.createdAt}>{formatDateTime(cm.createdAt)}</time>
                    </p>
                    <p className="preserve-lines">{cm.body}</p>
                  </li>
                ))}
              </ul>
            )}
            <form className="comment-form" onSubmit={postComment}>
              <label htmlFor="new-comment" className="visually-hidden">
                {t('run.comment')}
              </label>
              <textarea id="new-comment" rows={2} maxLength={4000} placeholder={t('run.comment')} value={comment} onChange={(e) => setComment(e.target.value)} />
              <button type="submit" className="button" disabled={!comment.trim()}>
                {t('run.post')}
              </button>
            </form>
          </Card>
        </div>

        <div className="run-grid__side">
          <Card title={t('run.details')}>
            <dl className="facts">
              {c.templateId !== null && (
                <>
                  <dt>{t('run.template')}</dt>
                  <dd>
                    <Link to={`/templates/${c.templateId}`}>{t('run.templateVersion', { version: c.templateVersion ?? 1 })}</Link>
                  </dd>
                </>
              )}
              {c.occurrenceDate && (
                <>
                  <dt>{t('schedule.title')}</dt>
                  <dd>{t('run.scheduled', { date: formatDate(c.occurrenceDate) })}</dd>
                </>
              )}
              {c.createdByName && (
                <>
                  <dt>{t('run.details')}</dt>
                  <dd>{t('run.createdBy', { name: c.createdByName })}</dd>
                </>
              )}
            </dl>
            {c.templateCurrentVersion !== null && c.templateVersion !== null && c.templateCurrentVersion > c.templateVersion && (
              <p className="muted small">{t('run.templateChanged', { version: c.templateCurrentVersion })}</p>
            )}
          </Card>

          <Card title={t('common.export')}>
            <div className="export-group">
              <label className="field field--inline">
                <span className="field__label">{t('common.exportLanguage')}</span>
                <select value={exportLang} onChange={(e) => setExportLang(e.target.value as Locale)}>
                  <option value="fi">Suomi</option>
                  <option value="en">English</option>
                </select>
              </label>
              <a className="button" href={`/api/checklists/${c.id}/export.pdf?lang=${exportLang}`} download>
                <Download size={16} aria-hidden="true" /> PDF
              </a>
              <a className="button" href={`/api/checklists/${c.id}/export.csv?lang=${exportLang}`} download>
                <Download size={16} aria-hidden="true" /> CSV
              </a>
            </div>
          </Card>

          {canManage && c.status === 'open' && <ManageCard key={c.id} c={c} onSaved={setData} />}

          {(canManage || canDelete) && (
            <Card>
              <div className="stack">
                {canManage && c.status !== 'open' && (
                  <button type="button" className="button" onClick={() => void run(() => api.post<ChecklistDetail>(`/api/checklists/${c.id}/reopen`))}>
                    <RotateCcw size={16} aria-hidden="true" /> {t('run.reopen')}
                  </button>
                )}
                {canManage && c.status === 'open' && !cancelling && (
                  <button type="button" className="button button--danger-ghost" onClick={() => setCancelling(true)}>
                    <XCircle size={16} aria-hidden="true" /> {t('run.cancel')}
                  </button>
                )}
                {cancelling && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        const r = await api.post<ChecklistDetail>(`/api/checklists/${c.id}/cancel`, { note: cancelNote });
                        setCancelling(false);
                        return r;
                      });
                    }}
                  >
                    <p>{t('run.confirmCancel')}</p>
                    <Field label={t('run.cancelReason')} optional>
                      {(p) => <input {...p} maxLength={2000} value={cancelNote} onChange={(e) => setCancelNote(e.target.value)} />}
                    </Field>
                    <div className="row-tools">
                      <button type="submit" className="button button--small button--danger-ghost">
                        {t('run.cancel')}
                      </button>
                      <button type="button" className="button button--small button--ghost" onClick={() => setCancelling(false)}>
                        {t('common.close')}
                      </button>
                    </div>
                  </form>
                )}
                {canDelete && (
                  <button
                    type="button"
                    className="button button--danger-ghost"
                    onClick={() => {
                      if (window.confirm(t('run.confirmDelete'))) {
                        void run(async () => {
                          await api.delete(`/api/checklists/${c.id}`);
                          navigate('/checklists');
                        });
                      }
                    }}
                  >
                    <Trash2 size={16} aria-hidden="true" /> {t('run.delete')}
                  </button>
                )}
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
