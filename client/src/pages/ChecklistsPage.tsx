import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { FileUp, ListChecks, Plus, Search } from 'lucide-react';
import { api, fieldErrors, qs } from '../api/client.ts';
import type { Category, ChecklistDetail, ChecklistSummary, DirectoryUser, Page, TemplateSummary } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { useI18n } from '../i18n/index.tsx';
import { Card, CategoryChip, ChecklistCard, EmptyState, ErrorNotice, Field, Loading, PageHeader, Pagination, todayIso, useLoader } from '../components/ui.tsx';

const STATUSES = ['active', 'overdue', 'today', 'open', 'completed', 'cancelled', 'all'] as const;

export function ChecklistsPage() {
  const { t } = useI18n();
  const { canManage } = useAuth();
  const [params, setParams] = useSearchParams();
  const filters = {
    q: params.get('q') ?? '',
    status: params.get('status') ?? 'active',
    assignee: params.get('assignee') ?? 'any',
    categoryId: params.get('categoryId') ?? '',
    page: Number(params.get('page') ?? '1') || 1,
  };
  const [q, setQ] = useState(filters.q);
  const { data, error, loading } = useLoader(
    () => api.get<Page<ChecklistSummary>>(`/api/checklists${qs({ ...filters, assignee: filters.assignee === 'any' ? '' : filters.assignee, pageSize: 24 })}`),
    [params.toString()],
  );
  const { data: categories } = useLoader(() => api.get<Category[]>('/api/categories'), []);
  const { data: users } = useLoader(() => (canManage ? api.get<DirectoryUser[]>('/api/users/directory') : Promise.resolve([])), [canManage]);

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };

  const search = (e: FormEvent) => {
    e.preventDefault();
    update({ q });
  };

  return (
    <>
      <PageHeader
        title={t('checklists.title')}
        subtitle={t('checklists.subtitle')}
        actions={
          <>
            <Link to="/checklists/import" className="button">
              <FileUp size={18} aria-hidden="true" /> {t('checklists.import')}
            </Link>
            <Link to="/checklists/new" className="button button--primary">
              <Plus size={18} aria-hidden="true" /> {t('checklists.new')}
            </Link>
          </>
        }
      />
      <Card className="filters">
        <form className="filters__row filters__row--wrap" onSubmit={search} role="search">
          <div className="search-input search-input--grow">
            <Search size={18} aria-hidden="true" />
            <label htmlFor="checklist-search" className="visually-hidden">
              {t('checklists.search')}
            </label>
            <input id="checklist-search" type="search" placeholder={t('checklists.search')} value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => q !== filters.q && update({ q })} />
          </div>
          <label className="field field--inline">
            <span className="field__label">{t('checklists.status')}</span>
            <select value={filters.status} onChange={(e) => update({ status: e.target.value })}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`checklists.status.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="field field--inline">
            <span className="field__label">{t('checklists.assignee')}</span>
            <select value={filters.assignee} onChange={(e) => update({ assignee: e.target.value === 'any' ? '' : e.target.value })}>
              <option value="any">{t('checklists.assignee.any')}</option>
              <option value="me">{t('checklists.assignee.me')}</option>
              <option value="unassigned">{t('checklists.assignee.unassigned')}</option>
              {(users ?? []).map((u) => (
                <option key={u.id} value={String(u.id)}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field field--inline">
            <span className="field__label">{t('checklists.category')}</span>
            <select value={filters.categoryId} onChange={(e) => update({ categoryId: e.target.value })}>
              <option value="">{t('checklists.anyCategory')}</option>
              {(categories ?? []).map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          {params.toString() && (
            <button
              type="button"
              className="button button--ghost"
              onClick={() => {
                setQ('');
                setParams(new URLSearchParams(), { replace: true });
              }}
            >
              {t('common.clear')}
            </button>
          )}
        </form>
      </Card>

      <ErrorNotice error={error} />
      {loading && !data ? (
        <Loading />
      ) : data && data.items.length === 0 ? (
        <Card>
          <EmptyState icon={<ListChecks size={28} />}>{t('checklists.empty')}</EmptyState>
        </Card>
      ) : (
        data && (
          <>
            <p className="muted" role="status">
              {t('common.results', { count: data.total })}
            </p>
            <ul className="checklist-cards checklist-cards--grid">
              {data.items.map((c) => (
                <ChecklistCard key={c.id} c={c} />
              ))}
            </ul>
            <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => update({ page: String(p) })} />
          </>
        )
      )}
    </>
  );
}

export function NewChecklistPage() {
  const { t } = useI18n();
  const { canManage, user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { data: templates, error: loadError, loading } = useLoader(() => api.get<TemplateSummary[]>('/api/templates'), []);
  const { data: users } = useLoader(() => (canManage ? api.get<DirectoryUser[]>('/api/users/directory') : Promise.resolve([])), [canManage]);
  const [form, setForm] = useState({
    templateId: Number(params.get('template') ?? '0') || 0,
    dueDate: todayIso(),
    assigneeId: canManage ? '' : String(user?.id ?? ''),
    title: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const c = await api.post<ChecklistDetail>('/api/checklists', {
        templateId: form.templateId,
        dueDate: form.dueDate,
        assigneeId: form.assigneeId ? Number(form.assigneeId) : null,
        title: form.title,
      });
      navigate(`/checklists/${c.id}`);
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(err);
      setBusy(false);
    }
  };

  if (loading && !templates) return <Loading />;

  return (
    <>
      <PageHeader title={t('newChecklist.title')} subtitle={t('newChecklist.subtitle')} />
      <ErrorNotice error={error ?? loadError} />
      <form onSubmit={submit} noValidate>
        <Card title={t('newChecklist.template')}>
          {templates && templates.length === 0 ? (
            <EmptyState>{t('newChecklist.noTemplates')}</EmptyState>
          ) : (
            <fieldset className="template-picker">
              <legend className="visually-hidden">{t('newChecklist.template')}</legend>
              <div className="template-picker__grid">
                {(templates ?? []).map((tpl) => (
                  <label key={tpl.id} className={`template-option ${form.templateId === tpl.id ? 'template-option--selected' : ''}`}>
                    <input type="radio" name="template" className="visually-hidden" checked={form.templateId === tpl.id} onChange={() => setForm({ ...form, templateId: tpl.id })} />
                    <CategoryChip name={tpl.categoryName} color={tpl.categoryColor} />
                    <span className="template-option__name">{tpl.title}</span>
                    <span className="template-option__meta">{t('newChecklist.items', { count: tpl.itemCount })}</span>
                  </label>
                ))}
              </div>
              {errors.templateId && <p className="field__error">{errors.templateId}</p>}
            </fieldset>
          )}
        </Card>
        <Card>
          <div className="form-grid">
            <Field label={t('newChecklist.dueDate')} error={errors.dueDate}>
              {(p) => <input {...p} type="date" required value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />}
            </Field>
            {canManage ? (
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
            ) : (
              <p className="muted">{t('newChecklist.selfHint')}</p>
            )}
            <Field label={t('newChecklist.titleOverride')} hint={t('newChecklist.titleHint')} error={errors.title} optional>
              {(p) => <input {...p} maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />}
            </Field>
          </div>
          <div className="form-actions">
            <Link to="/checklists" className="button button--ghost">
              {t('common.cancel')}
            </Link>
            <button type="submit" className="button button--primary" disabled={busy || !form.templateId}>
              {t('newChecklist.start')}
            </button>
          </div>
        </Card>
      </form>
    </>
  );
}
