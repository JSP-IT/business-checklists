import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Download, History, Search } from 'lucide-react';
import { api, qs } from '../api/client.ts';
import type { Category, ChecklistSummary, DirectoryUser, Locale, Page } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { useI18n } from '../i18n/index.tsx';
import { Card, CategoryChip, EmptyState, ErrorNotice, Loading, PageHeader, Pagination, useLoader } from '../components/ui.tsx';

export function HistoryPage() {
  const { t, locale, formatDate, formatDateTime } = useI18n();
  const { canManage } = useAuth();
  const [params, setParams] = useSearchParams();
  const filters = {
    q: params.get('q') ?? '',
    status: params.get('status') === 'cancelled' ? 'cancelled' : 'completed',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    categoryId: params.get('categoryId') ?? '',
    assignee: params.get('assignee') ?? '',
    page: Number(params.get('page') ?? '1') || 1,
  };
  const [q, setQ] = useState(filters.q);
  const [chosenExportLang, setExportLang] = useState<Locale | null>(null);
  const exportLang = chosenExportLang ?? locale;
  const { data, error, loading } = useLoader(() => api.get<Page<ChecklistSummary>>(`/api/checklists${qs({ ...filters, pageSize: 50 })}`), [params.toString()]);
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
  const { page: _page, ...exportFilters } = filters;
  const csvHref = `/api/checklists/export.csv${qs({ ...exportFilters, lang: exportLang })}`;

  return (
    <>
      <PageHeader
        title={t('history.title')}
        subtitle={t('history.subtitle')}
        actions={
          <div className="export-group">
            <label className="field field--inline">
              <span className="field__label">{t('common.exportLanguage')}</span>
              <select value={exportLang} onChange={(e) => setExportLang(e.target.value as Locale)}>
                <option value="fi">Suomi</option>
                <option value="en">English</option>
              </select>
            </label>
            <a className="button" href={csvHref} download>
              <Download size={16} aria-hidden="true" /> {t('history.exportCsv')}
            </a>
          </div>
        }
      />
      <Card className="filters">
        <form className="filters__row filters__row--wrap" onSubmit={search} role="search">
          <div className="search-input search-input--grow">
            <Search size={18} aria-hidden="true" />
            <label htmlFor="history-search" className="visually-hidden">
              {t('checklists.search')}
            </label>
            <input id="history-search" type="search" placeholder={t('checklists.search')} value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => q !== filters.q && update({ q })} />
          </div>
          <label className="field field--inline">
            <span className="field__label">{t('history.from')}</span>
            <input type="date" value={filters.from} onChange={(e) => update({ from: e.target.value })} />
          </label>
          <label className="field field--inline">
            <span className="field__label">{t('history.to')}</span>
            <input type="date" value={filters.to} onChange={(e) => update({ to: e.target.value })} />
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
          {canManage && (
            <label className="field field--inline">
              <span className="field__label">{t('checklists.assignee')}</span>
              <select value={filters.assignee} onChange={(e) => update({ assignee: e.target.value })}>
                <option value="">{t('checklists.assignee.any')}</option>
                <option value="unassigned">{t('checklists.assignee.unassigned')}</option>
                {(users ?? []).map((u) => (
                  <option key={u.id} value={String(u.id)}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="checkbox">
            <input type="checkbox" checked={filters.status === 'cancelled'} onChange={(e) => update({ status: e.target.checked ? 'cancelled' : '' })} />
            {t('history.showCancelled')}
          </label>
        </form>
      </Card>

      <ErrorNotice error={error} />
      {loading && !data ? (
        <Loading />
      ) : data && data.items.length === 0 ? (
        <Card>
          <EmptyState icon={<History size={28} />}>{t('history.empty')}</EmptyState>
        </Card>
      ) : (
        data && (
          <>
            <p className="muted" role="status">
              {t('common.results', { count: data.total })}
            </p>
            <Card className="table-card">
              <table className="table table--responsive">
                <thead>
                  <tr>
                    <th scope="col">{t('history.checklist')}</th>
                    <th scope="col">{t('history.completed')}</th>
                    <th scope="col">{t('checklist.assignee')}</th>
                    <th scope="col">{t('history.result')}</th>
                    <th scope="col">
                      <span className="visually-hidden">PDF</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((c) => (
                    <tr key={c.id}>
                      <td data-label={t('history.checklist')}>
                        <Link to={`/checklists/${c.id}`} className="table__primary">
                          {c.title}
                        </Link>
                        <span className="table__sub">
                          <CategoryChip name={c.categoryName} color={c.categoryColor} /> {t('checklist.due', { date: formatDate(c.dueDate) })}
                        </span>
                      </td>
                      <td data-label={t('history.completed')}>
                        {c.completedAt && <time dateTime={c.completedAt}>{formatDateTime(c.completedAt)}</time>}
                        <span className="table__sub">{c.completedByName}</span>
                      </td>
                      <td data-label={t('checklist.assignee')}>{c.assigneeName ?? t('common.shared')}</td>
                      <td data-label={t('history.result')}>
                        <span className={c.doneCount === c.itemCount ? 'result result--full' : 'result'}>{t('checklist.progress', { done: c.doneCount, total: c.itemCount })}</span>
                      </td>
                      <td className="table__actions">
                        <a className="button button--small" href={`/api/checklists/${c.id}/export.pdf?lang=${exportLang}`} download aria-label={`PDF: ${c.title}`}>
                          <Download size={14} aria-hidden="true" /> PDF
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => update({ page: String(p) })} />
          </>
        )
      )}
    </>
  );
}
