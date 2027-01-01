import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { CheckCircle2, FileUp } from 'lucide-react';
import { api, ApiError, fieldErrors } from '../api/client.ts';
import type { ActionTask, DirectoryUser, DiscrepancyTask, ImportedTasks, TaskImportPreview } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { suiteAppName } from '../i18n/app-names.ts';
import { useI18n, type MessageKey } from '../i18n/index.tsx';
import { Card, ErrorNotice, Field, NewTabLink, Notice, PageHeader, todayIso, useLoader } from '../components/ui.tsx';

/** The largest file that the server takes. */
const MAX_FILE_BYTES = 1024 * 1024;

/** The files that can be imported: the app that saves them and the address that reads them. */
const STOCK_COUNT = { app: 'stock-counter', api: '/api/discrepancy-tasks' };
const SECURITY_REVIEW = { app: 'security-audit-toolkit', api: '/api/corrective-actions' };
/** Any other file goes to the first one, and the server says that it is not a task file. */
const kindOf = (file: unknown) => ((file as { format?: unknown } | null)?.format === 'business-suite/corrective-actions' ? SECURITY_REVIEW : STOCK_COUNT);

/** The person's choice and texts for one task of the file. */
interface Draft {
  chosen: boolean;
  title: string;
  instructions: string;
}

interface Loaded {
  /** The file as it was read; it is sent again with the choices, and the server checks it again. */
  file: unknown;
  preview: TaskImportPreview;
}

/** Problems that have a text of their own; the others have the common ones. */
const PROBLEMS: Record<string, MessageKey> = {
  too_large: 'importTasks.error.tooLarge',
  unreadable: 'importTasks.error.unreadable',
  unsupported_format: 'importTasks.error.format',
  unsupported_version: 'importTasks.error.version',
  invalid_file: 'importTasks.error.invalid',
  invalid_actions: 'importTasks.error.actions',
  not_open: 'importTasks.error.destination',
  not_a_destination: 'importTasks.error.destination',
};

function ImportProblem({ error, app }: { error: unknown; app: string }) {
  const { t, locale } = useI18n();
  const key = error instanceof ApiError ? PROBLEMS[error.code] : undefined;
  if (!key) return <ErrorNotice error={error} />;
  return <Notice kind="error">{t(key, { detail: (error as ApiError).message, app: suiteAppName(app, locale) })}</Notice>;
}

/** What the file tells about a task, above its texts. */
function Facts({ task }: { task: DiscrepancyTask | ActionTask }) {
  const { t, formatDate } = useI18n();
  if ('risk' in task) {
    return (
      <p className="muted small">
        {t(`importTasks.severity.${task.severity}`)} · {task.dueOn ? t('importTasks.due', { date: formatDate(task.dueOn) }) : t('importTasks.noDue')} ·{' '}
        <NewTabLink url={task.url}>{t('importTasks.risk', { number: task.risk.number, title: task.risk.title })}</NewTabLink>
      </p>
    );
  }
  return (
    <p className="muted small">
      {t(`importTasks.kind.${task.kind}`)} · {t('importTasks.expected', { value: task.expected ?? t('importTasks.notListed') })} ·{' '}
      {t('importTasks.counted', { value: task.counted ?? t('importTasks.notCounted') })} · {t('importTasks.difference', { value: task.difference })}
    </p>
  );
}

/** What the task is about, for choosing it. */
const subjectOf = (task: DiscrepancyTask | ActionTask) => ('risk' in task ? task.title : task.product.name || task.product.sku || task.product.barcode);
const dueOnOf = (task: DiscrepancyTask | ActionTask) => ('risk' in task ? task.dueOn : null);

/**
 * Tasks from a file: the discrepancies of a stock count (docs/discrepancy-tasks.md) or the corrective actions of a
 * security review (docs/corrective-actions.md). Choosing a file only shows what it proposes. The tasks are made when the
 * person confirms, and the ones that are in the app already are never made again.
 */
export function ImportTasksPage() {
  const { t, locale, formatDate, formatDateTime } = useI18n();
  const { canManage, user } = useAuth();
  const { data: users } = useLoader(() => (canManage ? api.get<DirectoryUser[]>('/api/users/directory') : Promise.resolve([])), [canManage]);
  const [kind, setKind] = useState(STOCK_COUNT);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [to, setTo] = useState({ type: 'new' as 'new' | 'existing', title: '', dueDate: todayIso() as string | null, assigneeId: canManage ? '' : String(user?.id ?? ''), checklistId: '' });
  const [result, setResult] = useState<ImportedTasks | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const reset = () => {
    setLoaded(null);
    setDrafts({});
    setError(null);
    setErrors({});
    setResult(null);
  };

  const read = async (chosen: File) => {
    reset();
    setBusy(true);
    try {
      if (chosen.size > MAX_FILE_BYTES) throw new ApiError(400, 'too_large', '');
      let file: unknown;
      try {
        file = JSON.parse(await chosen.text());
      } catch {
        throw new ApiError(400, 'unreadable', '');
      }
      const source = kindOf(file);
      setKind(source);
      const preview = await api.post<TaskImportPreview>(`${source.api}/preview`, { file, lang: locale });
      setLoaded({ file, preview });
      setDrafts(Object.fromEntries(preview.tasks.map((x) => [x.sourceId, { chosen: x.imported === null, title: x.title, instructions: x.instructions }])));
      // Corrective actions propose the due date, until the person chooses another one.
      setTo((d) => ({ ...d, type: 'new', title: preview.checklistTitle, checklistId: '', dueDate: source === SECURITY_REVIEW ? null : (d.dueDate ?? todayIso()) }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
      // The same file can be chosen again after it has been corrected.
      if (input.current) input.current.value = '';
    }
  };

  const fresh = loaded?.preview.tasks.filter((x) => x.imported === null) ?? [];
  const imported = loaded?.preview.tasks.filter((x) => x.imported !== null) ?? [];
  const chosen = fresh.filter((x) => drafts[x.sourceId]?.chosen);
  const dueDate = to.dueDate ?? chosen.flatMap((x) => dueOnOf(x) ?? []).sort()[0] ?? todayIso();
  const target = to.type === 'new' ? to.title.trim() : (loaded?.preview.destinations.find((d) => String(d.id) === to.checklistId)?.title ?? '');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!loaded) return;
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      const done = await api.post<ImportedTasks>(`${kind.api}/import`, {
        file: loaded.file,
        destination:
          to.type === 'new'
            ? { type: 'new', title: to.title, dueDate, assigneeId: to.assigneeId ? Number(to.assigneeId) : null }
            : { type: 'existing', checklistId: Number(to.checklistId) },
        tasks: chosen.map(({ sourceId }) => ({ sourceId, title: drafts[sourceId]!.title, instructions: drafts[sourceId]!.instructions })),
      });
      setLoaded(null);
      setResult(done);
    } catch (err) {
      setError(err);
      setErrors(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  };

  const change = (id: string, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...d[id]!, ...patch } }));

  return (
    <>
      <nav className="breadcrumb" aria-label={t('common.back')}>
        <Link to="/checklists">{t('nav.checklists')}</Link>
      </nav>
      <PageHeader title={t('importTasks.title')} subtitle={t('importTasks.subtitle')} />

      {result && (
        <Card title={t('importTasks.doneTitle')}>
          <Notice kind={result.created > 0 ? 'success' : 'info'}>
            {result.created > 0 && <div>{t('importTasks.created', { count: result.created })}</div>}
            {result.alreadyImported.length > 0 && <div>{t('importTasks.skipped', { count: result.alreadyImported.length })}</div>}
          </Notice>
          <div className="form-actions">
            <button type="button" className="button" onClick={reset}>
              {t('importTasks.another')}
            </button>
            {result.checklistId !== null && (
              <Link to={`/checklists/${result.checklistId}`} className="button button--primary">
                {t('importTasks.open')}
              </Link>
            )}
          </div>
        </Card>
      )}

      {!result && (
        <Card title={t('importTasks.file')}>
          {!loaded && <ImportProblem error={error} app={kind.app} />}
          <Field label={t('importTasks.choose')} hint={t('importTasks.fileHint')}>
            {(p) => (
              <input
                {...p}
                ref={input}
                type="file"
                accept=".json,application/json"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void read(f);
                }}
              />
            )}
          </Field>
          {loaded?.preview.count && (
            <p role="status">
              <FileUp size={16} aria-hidden="true" />{' '}
              {t('importTasks.count', {
                name: loaded.preview.count.name || t('importTasks.unnamed'),
                time: formatDateTime(loaded.preview.count.completedAt),
              })}{' '}
              {t('importTasks.found', { count: loaded.preview.tasks.length })}
            </p>
          )}
          {loaded?.preview.exportedAt && (
            <>
              <p role="status">
                <FileUp size={16} aria-hidden="true" /> {t('importTasks.actions', { time: formatDateTime(loaded.preview.exportedAt) })}{' '}
                {t('importTasks.foundActions', { count: loaded.preview.tasks.length })}
              </p>
              <p>{t('importTasks.oneWay')}</p>
            </>
          )}
        </Card>
      )}

      {imported.length > 0 && (
        <Card title={t('importTasks.already')}>
          <p>{t('importTasks.alreadyText')}</p>
          <ul className="compact-list">
            {imported.map((x) => (
              <li key={x.sourceId}>
                <span>{x.title}</span>
                <span>
                  <span className="badge badge--done">
                    <CheckCircle2 size={14} aria-hidden="true" /> {t('importTasks.imported')}
                  </span>
                </span>
                {x.imported?.checklist ? (
                  <Link to={`/checklists/${x.imported.checklist.id}`}>{x.imported.checklist.title}</Link>
                ) : (
                  <span className="muted">{t('importTasks.elsewhere')}</span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {fresh.length > 0 && loaded && (
        <form onSubmit={submit} noValidate>
          <Card title={t('importTasks.tasks')}>
            <p>{t('importTasks.tasksText')}</p>
            <ul className="editor-list">
              {fresh.map((x, i) => {
                const draft = drafts[x.sourceId]!;
                const at = chosen.indexOf(x);
                return (
                  <li key={x.sourceId} className="editor-item">
                    <div className="editor-item__body">
                      <label className="checkbox">
                        <input type="checkbox" checked={draft.chosen} onChange={(e) => change(x.sourceId, { chosen: e.target.checked })} />
                        {t('importTasks.include', { n: i + 1, product: subjectOf(x) })}
                      </label>
                      <Facts task={x} />
                      {draft.chosen && (
                        <>
                          <Field label={t('template.itemTitle', { n: i + 1 })} error={errors[`tasks.${at}.title`]}>
                            {(p) => <input {...p} required maxLength={300} value={draft.title} onChange={(e) => change(x.sourceId, { title: e.target.value })} />}
                          </Field>
                          <Field
                            label={t('importTasks.description', { n: i + 1 })}
                            hint={'shortened' in x && x.shortened ? t('importTasks.shortened') : undefined}
                            error={errors[`tasks.${at}.instructions`]}
                            optional
                          >
                            {(p) => <textarea {...p} rows={8} maxLength={4000} value={draft.instructions} onChange={(e) => change(x.sourceId, { instructions: e.target.value })} />}
                          </Field>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title={t('importTasks.destination')}>
            <fieldset className="radio-group">
              <legend className="visually-hidden">{t('importTasks.destination')}</legend>
              <label className="radio-option">
                <input type="radio" name="destination" checked={to.type === 'new'} onChange={() => setTo({ ...to, type: 'new' })} />
                {t('importTasks.new')}
              </label>
              <label className="radio-option">
                <input type="radio" name="destination" checked={to.type === 'existing'} disabled={loaded.preview.destinations.length === 0} onChange={() => setTo({ ...to, type: 'existing' })} />
                {loaded.preview.destinations.length === 0 ? t('importTasks.noExisting') : t('importTasks.existing')}
              </label>
            </fieldset>
            {to.type === 'new' ? (
              <div className="form-grid">
                <Field label={t('newChecklist.titleOverride')} error={errors['destination.title']}>
                  {(p) => <input {...p} required maxLength={200} value={to.title} onChange={(e) => setTo({ ...to, title: e.target.value })} />}
                </Field>
                <Field label={t('newChecklist.dueDate')} hint={to.dueDate === null && chosen.some(dueOnOf) ? t('importTasks.dueHint') : undefined} error={errors['destination.dueDate']}>
                  {(p) => <input {...p} type="date" required value={dueDate} onChange={(e) => setTo({ ...to, dueDate: e.target.value })} />}
                </Field>
                {canManage ? (
                  <Field label={t('newChecklist.assignee')} error={errors['destination.assigneeId']}>
                    {(p) => (
                      <select {...p} value={to.assigneeId} onChange={(e) => setTo({ ...to, assigneeId: e.target.value })}>
                        <option value="">{t('newChecklist.sharedOption')}</option>
                        {(users ?? []).map((u) => (
                          <option key={u.id} value={String(u.id)}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                ) : (
                  <p className="muted">{t('newChecklist.selfHint')}</p>
                )}
              </div>
            ) : (
              <Field label={t('importTasks.checklist')} hint={canManage ? undefined : t('importTasks.ownHint')}>
                {(p) => (
                  <select {...p} value={to.checklistId} onChange={(e) => setTo({ ...to, checklistId: e.target.value })}>
                    <option value="">{t('importTasks.pick')}</option>
                    {loaded.preview.destinations.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {`${d.title} · ${formatDate(d.dueDate)} · ${d.assigneeName ?? t('common.shared')}`}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            <p role="status">
              {chosen.length === 0
                ? t('importTasks.noneChosen')
                : target
                  ? t(to.type === 'new' ? 'importTasks.confirmNew' : 'importTasks.confirmExisting', { count: chosen.length, title: target })
                  : t('importTasks.noDestination')}
            </p>
            <ImportProblem error={error} app={kind.app} />
            <div className="form-actions">
              <button type="button" className="button button--ghost" onClick={reset}>
                {t('common.cancel')}
              </button>
              <button type="submit" className="button button--primary" disabled={busy || chosen.length === 0 || !target}>
                {t('importTasks.create', { count: chosen.length })}
              </button>
            </div>
          </Card>
        </form>
      )}
    </>
  );
}
