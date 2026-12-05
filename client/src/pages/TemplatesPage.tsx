import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Archive, ArrowDown, ArrowUp, CalendarClock, Copy, LayoutTemplate, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { api, fieldErrors } from '../api/client.ts';
import type {
  Category,
  DirectoryUser,
  Frequency,
  Schedule,
  ScheduleInput,
  TemplateDetail,
  TemplateItem,
  TemplateSummary,
  TemplateVersion,
} from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { useI18n } from '../i18n/index.tsx';
import { describeSchedule } from '../components/schedule.ts';
import { Card, CategoryChip, EmptyState, ErrorNotice, Field, Flash, Loading, Notice, PageHeader, todayIso, useFlash, useLoader } from '../components/ui.tsx';

export function TemplatesPage() {
  const { t } = useI18n();
  const { canManage } = useAuth();
  const [params, setParams] = useSearchParams();
  const archived = params.get('archived') === 'only';
  const categoryId = params.get('categoryId') ?? '';
  const [q, setQ] = useState(params.get('q') ?? '');
  const { data, error, loading } = useLoader(
    () => api.get<TemplateSummary[]>(`/api/templates?archived=${archived ? 'only' : 'exclude'}${categoryId ? `&categoryId=${categoryId}` : ''}${params.get('q') ? `&q=${encodeURIComponent(params.get('q')!)}` : ''}`),
    [params.toString()],
  );
  const { data: categories } = useLoader(() => api.get<Category[]>('/api/categories'), []);

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const search = (e: FormEvent) => {
    e.preventDefault();
    set('q', q);
  };

  return (
    <>
      <PageHeader
        title={t('templates.title')}
        subtitle={t('templates.subtitle')}
        actions={
          canManage && (
            <Link to="/templates/new" className="button button--primary">
              <Plus size={18} aria-hidden="true" /> {t('templates.new')}
            </Link>
          )
        }
      />
      <Card className="filters">
        <form className="filters__row filters__row--wrap" onSubmit={search} role="search">
          <div className="search-input search-input--grow">
            <Search size={18} aria-hidden="true" />
            <label htmlFor="template-search" className="visually-hidden">
              {t('templates.search')}
            </label>
            <input id="template-search" type="search" placeholder={t('templates.search')} value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => set('q', q)} />
          </div>
          <label className="field field--inline">
            <span className="field__label">{t('checklists.category')}</span>
            <select value={categoryId} onChange={(e) => set('categoryId', e.target.value)}>
              <option value="">{t('checklists.anyCategory')}</option>
              {(categories ?? []).map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={archived} onChange={(e) => set('archived', e.target.checked ? 'only' : '')} />
            {t('templates.showArchived')}
          </label>
        </form>
      </Card>
      <ErrorNotice error={error} />
      {loading && !data ? (
        <Loading />
      ) : data && data.length === 0 ? (
        <Card>
          <EmptyState icon={<LayoutTemplate size={28} />}>{t('templates.empty')}</EmptyState>
        </Card>
      ) : (
        <ul className="template-cards">
          {(data ?? []).map((tpl) => (
            <li key={tpl.id} className="template-card">
              <div className="template-card__top">
                <CategoryChip name={tpl.categoryName} color={tpl.categoryColor} />
                <span className="muted small">{t('templates.version', { version: tpl.version })}</span>
              </div>
              <h2>
                <Link to={`/templates/${tpl.id}`}>{tpl.title}</Link>
              </h2>
              {tpl.description && <p className="template-card__desc">{tpl.description}</p>}
              <p className="template-card__meta">
                <span>{t('templates.items', { count: tpl.itemCount })}</span>
                <span>
                  <CalendarClock size={14} aria-hidden="true" /> {tpl.scheduleCount ? t('templates.schedules', { count: tpl.scheduleCount }) : t('templates.noSchedule')}
                </span>
              </p>
              {!tpl.archivedAt && (
                <div className="template-card__footer">
                  <Link to={`/checklists/new?template=${tpl.id}`} className="button button--small button--primary">
                    {t('templates.start')}
                  </Link>
                  <Link to={`/templates/${tpl.id}`} className="button button--small">
                    {t('templates.open')}
                  </Link>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const emptyItem = (): TemplateItem => ({ title: '', instructions: '', required: true });

function ItemsEditor({ items, setItems, errors, readOnly }: { items: TemplateItem[]; setItems: (i: TemplateItem[]) => void; errors: Record<string, string>; readOnly: boolean }) {
  const { t } = useI18n();
  const update = (i: number, patch: Partial<TemplateItem>) => setItems(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...items];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x!);
    setItems(next);
  };
  return (
    <>
      <ol className="editor-list">
        {items.map((item, i) => (
          <li key={i} className="editor-item">
            <span className="editor-item__number" aria-hidden="true">
              {i + 1}
            </span>
            <div className="editor-item__body">
              <Field label={t('template.itemTitle', { n: i + 1 })} error={errors[`items.${i}.title`]}>
                {(p) => <input {...p} required maxLength={300} readOnly={readOnly} value={item.title} onChange={(e) => update(i, { title: e.target.value })} />}
              </Field>
              <Field label={t('template.itemInstructions', { n: i + 1 })} optional>
                {(p) => <textarea {...p} rows={2} maxLength={4000} readOnly={readOnly} value={item.instructions} onChange={(e) => update(i, { instructions: e.target.value })} />}
              </Field>
              <label className="checkbox">
                <input type="checkbox" disabled={readOnly} checked={item.required} onChange={(e) => update(i, { required: e.target.checked })} />
                {t('template.required')}
              </label>
            </div>
            {!readOnly && (
              <div className="row-tools row-tools--vertical">
                <button type="button" className="icon-button" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('template.moveUp', { n: i + 1 })}>
                  <ArrowUp size={18} />
                </button>
                <button type="button" className="icon-button" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={t('template.moveDown', { n: i + 1 })}>
                  <ArrowDown size={18} />
                </button>
                <button type="button" className="icon-button icon-button--danger" disabled={items.length === 1} onClick={() => setItems(items.filter((_, j) => j !== i))} aria-label={t('template.remove', { n: i + 1 })}>
                  <Trash2 size={18} />
                </button>
              </div>
            )}
          </li>
        ))}
      </ol>
      {errors.items && <p className="field__error">{errors.items}</p>}
      {!readOnly && (
        <button type="button" className="button" onClick={() => setItems([...items, emptyItem()])}>
          <Plus size={16} aria-hidden="true" /> {t('template.addItem')}
        </button>
      )}
    </>
  );
}

const FREQUENCIES: Frequency[] = ['daily', 'weekly', 'monthly', 'yearly'];

function newSchedule(): ScheduleInput {
  const today = todayIso();
  return { frequency: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5], monthDay: Number(today.slice(8, 10)), month: Number(today.slice(5, 7)), startDate: today, endDate: null, dueOffsetDays: 0, assigneeId: null, active: true };
}

function ScheduleForm({ templateId, schedule, onDone }: { templateId: number; schedule: Schedule | null; onDone: () => void }) {
  const { t, formatDate, monthName } = useI18n();
  const { data: users } = useLoader(() => api.get<DirectoryUser[]>('/api/users/directory'), []);
  const [form, setForm] = useState<ScheduleInput>(() => {
    if (!schedule) return newSchedule();
    const { frequency, interval, weekdays, monthDay, month, startDate, endDate, dueOffsetDays, assigneeId, active } = schedule;
    return { frequency, interval, weekdays, monthDay, month, startDate, endDate, dueOffsetDays, assigneeId, active };
  });
  const [preview, setPreview] = useState<string[] | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const set = (patch: Partial<ScheduleInput>) => setForm((f) => ({ ...f, ...patch }));
  const body = {
    ...form,
    weekdays: form.frequency === 'weekly' ? form.weekdays : [],
    monthDay: form.frequency === 'monthly' || form.frequency === 'yearly' ? form.monthDay : null,
    month: form.frequency === 'yearly' ? form.month : null,
  };
  const bodyKey = JSON.stringify(body);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      api
        .post<{ dates: string[] }>('/api/schedules/preview', JSON.parse(bodyKey))
        .then((r) => live && setPreview(r.dates))
        .catch(() => live && setPreview(null));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [bodyKey]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    setError(null);
    try {
      if (schedule) await api.put(`/api/schedules/${schedule.id}`, body);
      else await api.post(`/api/templates/${templateId}/schedules`, body);
      onDone();
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(err);
    }
  };

  return (
    <form className="schedule-form" onSubmit={submit} noValidate>
      <ErrorNotice error={error} />
      <div className="form-grid">
        <Field label={t('schedule.frequency')}>
          {(p) => (
            <select {...p} value={form.frequency} onChange={(e) => set({ frequency: e.target.value as Frequency, interval: 1 })}>
              {FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {t(`schedule.frequency.${f}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={`${t('schedule.interval')} … ${t(`schedule.unit.${form.frequency}`)}`} error={errors.interval}>
          {(p) => <input {...p} type="number" min={1} inputMode="numeric" value={form.interval} onChange={(e) => set({ interval: Number(e.target.value) || 1 })} />}
        </Field>
      </div>
      {form.frequency === 'weekly' && (
        <fieldset className="weekday-picker">
          <legend>{t('schedule.weekdays')}</legend>
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <label key={d} className="weekday-picker__day">
              <input
                type="checkbox"
                checked={form.weekdays.includes(d)}
                onChange={(e) => set({ weekdays: e.target.checked ? [...form.weekdays, d].sort() : form.weekdays.filter((x) => x !== d) })}
              />
              <span aria-hidden="true">{t(`weekday.short.${d}` as 'weekday.short.1')}</span>
              <span className="visually-hidden">{t(`weekday.${d}` as 'weekday.1')}</span>
            </label>
          ))}
          {errors.weekdays && <p className="field__error">{errors.weekdays}</p>}
        </fieldset>
      )}
      {(form.frequency === 'monthly' || form.frequency === 'yearly') && (
        <div className="form-grid">
          {form.frequency === 'yearly' && (
            <Field label={t('schedule.month')} error={errors.month}>
              {(p) => (
                <select {...p} value={form.month ?? 1} onChange={(e) => set({ month: Number(e.target.value) })}>
                  {Array.from({ length: 12 }, (_, i) => (
                    <option key={i + 1} value={i + 1}>
                      {monthName(i + 1)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          <Field label={t('schedule.monthDay')} hint={t('schedule.monthDayHint')} error={errors.monthDay}>
            {(p) => <input {...p} type="number" min={1} max={31} inputMode="numeric" value={form.monthDay ?? ''} onChange={(e) => set({ monthDay: Number(e.target.value) || null })} />}
          </Field>
        </div>
      )}
      <div className="form-grid">
        <Field label={t('schedule.startDate')} error={errors.startDate}>
          {(p) => <input {...p} type="date" required value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} />}
        </Field>
        <Field label={t('schedule.endDate')} error={errors.endDate} optional>
          {(p) => <input {...p} type="date" value={form.endDate ?? ''} onChange={(e) => set({ endDate: e.target.value || null })} />}
        </Field>
        <Field label={t('schedule.dueOffset')} hint={t('schedule.dueOffsetHint')} error={errors.dueOffsetDays}>
          {(p) => <input {...p} type="number" min={0} max={365} inputMode="numeric" value={form.dueOffsetDays} onChange={(e) => set({ dueOffsetDays: Number(e.target.value) || 0 })} />}
        </Field>
        <Field label={t('schedule.assignee')} error={errors.assigneeId}>
          {(p) => (
            <select {...p} value={form.assigneeId ?? ''} onChange={(e) => set({ assigneeId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">{t('newChecklist.sharedOption')}</option>
              {(users ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={form.active} onChange={(e) => set({ active: e.target.checked })} />
        {t('schedule.active')}
      </label>
      <div className="schedule-preview" aria-live="polite">
        <strong>{describeSchedule(body, t, formatDate, monthName)}</strong>
        {preview && preview.length > 0 && (
          <span>
            {t('schedule.preview')}: {preview.map((d) => formatDate(d)).join(', ')}
          </span>
        )}
      </div>
      <div className="form-actions">
        <button type="button" className="button button--ghost" onClick={onDone}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="button button--primary">
          {t('schedule.save')}
        </button>
      </div>
    </form>
  );
}

function Schedules({ template, readOnly, reload }: { template: TemplateDetail; readOnly: boolean; reload: () => Promise<void> }) {
  const { t, formatDate, monthName } = useI18n();
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const done = async () => {
    setEditing(null);
    await reload();
  };
  const remove = async (s: Schedule) => {
    if (!window.confirm(t('schedule.confirmDelete'))) return;
    try {
      await api.delete(`/api/schedules/${s.id}`);
      await reload();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <Card
      title={t('schedule.title')}
      actions={
        !readOnly &&
        editing === null && (
          <button type="button" className="button button--small" onClick={() => setEditing('new')}>
            <Plus size={16} aria-hidden="true" /> {t('schedule.add')}
          </button>
        )
      }
    >
      <ErrorNotice error={error} />
      {template.schedules.length === 0 && editing !== 'new' && <EmptyState icon={<CalendarClock size={28} />}>{t('schedule.empty')}</EmptyState>}
      <ul className="schedule-list">
        {template.schedules.map((s) =>
          editing === s.id ? (
            <li key={s.id}>
              <ScheduleForm templateId={template.id} schedule={s} onDone={() => void done()} />
            </li>
          ) : (
            <li key={s.id} className={`schedule-row ${s.active ? '' : 'schedule-row--paused'}`}>
              <div>
                <strong>{describeSchedule(s, t, formatDate, monthName)}</strong>
                <span className="muted block">
                  {t('schedule.assignee')}: {s.assigneeName ?? t('common.shared')}
                  {' · '}
                  {s.active
                    ? s.nextOccurrences.length
                      ? `${t('schedule.next')}: ${s.nextOccurrences.map((d) => formatDate(d)).join(', ')}`
                      : t('schedule.active')
                    : t('schedule.paused')}
                </span>
              </div>
              {!readOnly && (
                <div className="row-tools">
                  <button type="button" className="button button--small" onClick={() => setEditing(s.id)}>
                    {t('common.edit')}
                  </button>
                  <button type="button" className="icon-button icon-button--danger" onClick={() => void remove(s)} aria-label={t('schedule.delete')}>
                    <Trash2 size={18} />
                  </button>
                </div>
              )}
            </li>
          ),
        )}
      </ul>
      {editing === 'new' && <ScheduleForm templateId={template.id} schedule={null} onDone={() => void done()} />}
    </Card>
  );
}

export function TemplateEditPage() {
  const { id } = useParams();
  const isNew = id === 'new';
  const { t, formatDate } = useI18n();
  const { canManage } = useAuth();
  const navigate = useNavigate();
  const { data: template, setData, error: loadError, loading, reload } = useLoader(
    () => (isNew ? Promise.resolve(null) : api.get<TemplateDetail>(`/api/templates/${id}`)),
    [id],
  );
  const { data: categories } = useLoader(() => api.get<Category[]>('/api/categories'), []);
  const [form, setForm] = useState<{ title: string; description: string; categoryId: number | null; items: TemplateItem[] } | null>(isNew ? { title: '', description: '', categoryId: null, items: [emptyItem()] } : null);
  const [viewing, setViewing] = useState<TemplateVersion | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash(6000);

  useEffect(() => {
    if (template) {
      setForm({
        title: template.title,
        description: template.description,
        categoryId: template.categoryId,
        items: template.items.map(({ title, instructions, required }) => ({ title, instructions, required })),
      });
    }
  }, [template]);

  if (loading && !template && !isNew) return <Loading />;
  if (!isNew && !template) return <ErrorNotice error={loadError} />;
  if (!form) return <Loading />;

  const readOnly = !canManage || !!template?.archivedAt;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    setError(null);
    try {
      if (isNew) {
        const created = await api.post<TemplateDetail>('/api/templates', form);
        navigate(`/templates/${created.id}`, { replace: true });
      } else {
        const saved = await api.put<TemplateDetail>(`/api/templates/${id}`, form);
        setData(saved);
        setFlash(saved.newVersion ? t('template.savedVersion', { version: saved.version }) : t('common.saved'));
      }
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(err);
    }
  };

  const action = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err);
    }
  };

  const showVersion = async (version: number) => {
    if (!template) return;
    await action(async () => setViewing(await api.get<TemplateVersion>(`/api/templates/${template.id}/versions/${version}`)));
  };

  return (
    <>
      <nav className="breadcrumb" aria-label={t('common.back')}>
        <Link to="/templates">{t('nav.templates')}</Link>
      </nav>
      <PageHeader
        title={isNew ? t('template.new') : template!.title}
        subtitle={template ? t('templates.version', { version: template.version }) : undefined}
        actions={
          template &&
          canManage && (
            <>
              {!template.archivedAt && (
                <Link to={`/checklists/new?template=${template.id}`} className="button button--primary">
                  {t('templates.start')}
                </Link>
              )}
              <button
                type="button"
                className="button"
                onClick={() =>
                  void action(async () => {
                    const r = await api.post<{ id: number }>(`/api/templates/${template.id}/duplicate`, { title: t('template.copyOf', { title: template.title }) });
                    navigate(`/templates/${r.id}`);
                  })
                }
              >
                <Copy size={16} aria-hidden="true" /> {t('template.duplicate')}
              </button>
              <button
                type="button"
                className="button"
                onClick={() => void action(async () => setData(await api.post<TemplateDetail>(`/api/templates/${template.id}/${template.archivedAt ? 'restore' : 'archive'}`)))}
              >
                {template.archivedAt ? <RotateCcw size={16} aria-hidden="true" /> : <Archive size={16} aria-hidden="true" />}{' '}
                {template.archivedAt ? t('template.restore') : t('template.archive')}
              </button>
            </>
          )
        }
      />
      <ErrorNotice error={error} />
      {template?.archivedAt && <Notice kind="warning">{t('template.archivedNotice')}</Notice>}
      {!canManage && <Notice kind="info">{t('template.readOnly')}</Notice>}

      <div className="run-grid">
        <div className="run-grid__main">
          <form onSubmit={save} noValidate>
            <Card title={t('template.details')}>
              <div className="form-grid">
                <Field label={t('template.name')} error={errors.title}>
                  {(p) => <input {...p} required maxLength={200} readOnly={readOnly} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />}
                </Field>
                <Field label={t('template.category')} error={errors.categoryId}>
                  {(p) => (
                    <select {...p} disabled={readOnly} value={form.categoryId ?? ''} onChange={(e) => setForm({ ...form, categoryId: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">{t('template.noCategory')}</option>
                      {(categories ?? []).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </div>
              <Field label={t('template.description')} hint={t('template.descriptionHint')} error={errors.description} optional>
                {(p) => <textarea {...p} rows={2} maxLength={2000} readOnly={readOnly} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}
              </Field>
            </Card>
            <Card title={t('template.items')}>
              {!readOnly && !isNew && <p className="muted small">{t('template.versioningHint')}</p>}
              <ItemsEditor items={form.items} setItems={(items) => setForm({ ...form, items })} errors={errors} readOnly={readOnly} />
            </Card>
            {!readOnly && (
              <div className="form-actions form-actions--page">
                <Flash message={flash} />
                <button type="submit" className="button button--primary">
                  {t('common.save')}
                </button>
              </div>
            )}
          </form>
        </div>

        {template && (
          <div className="run-grid__side">
            <Schedules template={template} readOnly={readOnly} reload={reload} />
            <Card title={t('template.versions')}>
              <ul className="compact-list">
                {template.versions.map((v) => (
                  <li key={v.version}>
                    <span>
                      {t('template.versionLine', { version: v.version, date: formatDate(v.createdAt.slice(0, 10)) })}
                      {v.version === template.version && <span className="tag">{t('template.current')}</span>}
                    </span>
                    <span className="compact-list__meta">
                      {t('templates.items', { count: v.itemCount })}
                      {v.createdByName && ` · ${t('template.versionBy', { name: v.createdByName })}`}
                      {v.version !== template.version && (
                        <>
                          {' · '}
                          <button type="button" className="link-button" onClick={() => void showVersion(v.version)}>
                            {t('template.view')}
                          </button>
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {viewing && (
                <div className="version-view">
                  <h3>{t('template.viewingVersion', { version: viewing.version })}</h3>
                  <p>
                    <strong>{viewing.title}</strong>
                  </p>
                  <ol>
                    {viewing.items.map((i) => (
                      <li key={i.id}>
                        {i.title}
                        {!i.required && <span className="tag">{t('run.optional')}</span>}
                      </li>
                    ))}
                  </ol>
                  <button type="button" className="button button--small button--ghost" onClick={() => setViewing(null)}>
                    {t('common.close')}
                  </button>
                </div>
              )}
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
