import { Link } from 'react-router';
import { AlertTriangle, CalendarClock, CheckCircle2, ListChecks, Plus } from 'lucide-react';
import { api } from '../api/client.ts';
import type { Dashboard } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { useI18n } from '../i18n/index.tsx';
import { Card, ChecklistCard, EmptyState, ErrorNotice, Loading, PageHeader, useLoader } from '../components/ui.tsx';

export function DashboardPage() {
  const { t, formatDate } = useI18n();
  const { user, canManage } = useAuth();
  const { data, error, loading } = useLoader(() => api.get<Dashboard>('/api/dashboard'), []);

  if (loading && !data) return <Loading />;
  if (!data) return <ErrorNotice error={error} />;

  const firstName = user?.name.split(/\s+/)[0] ?? '';
  const kpis = [
    { key: 'overdue', value: data.counts.overdue, icon: <AlertTriangle size={20} />, tone: data.counts.overdue ? 'danger' : '', to: '/checklists?status=overdue' },
    { key: 'dueToday', value: data.counts.dueToday, icon: <CalendarClock size={20} />, tone: 'warning', to: '/checklists' },
    { key: 'open', value: data.counts.open, icon: <ListChecks size={20} />, tone: '', to: '/checklists' },
    { key: 'completedThisWeek', value: data.counts.completedThisWeek, icon: <CheckCircle2 size={20} />, tone: 'success', to: '/history' },
  ] as const;

  return (
    <>
      <PageHeader
        title={t('dashboard.title', { name: firstName })}
        subtitle={t('dashboard.subtitle', { date: formatDate(data.today, 'long') })}
        actions={
          <Link to="/checklists/new" className="button button--primary">
            <Plus size={18} aria-hidden="true" /> {t('checklists.new')}
          </Link>
        }
      />
      <ErrorNotice error={error} />

      <ul className="kpis">
        {kpis.map((k) => (
          <li key={k.key}>
            <Link to={k.to} className={`kpi ${k.tone ? `kpi--${k.tone}` : ''}`}>
              <span className="kpi__icon" aria-hidden="true">
                {k.icon}
              </span>
              <span className="kpi__value">{k.value}</span>
              <span className="kpi__label">{t(`kpi.${k.key}`)}</span>
            </Link>
          </li>
        ))}
      </ul>

      <div className="dashboard-grid">
        <div className="dashboard-grid__main">
          <Card title={t('dashboard.mine')} actions={<Link to="/checklists?assignee=me">{t('dashboard.viewAll')}</Link>}>
            {data.mine.length === 0 ? (
              <EmptyState icon={<CheckCircle2 size={28} />}>{t('dashboard.mineEmpty')}</EmptyState>
            ) : (
              <ul className="checklist-cards">
                {data.mine.map((c) => (
                  <ChecklistCard key={c.id} c={c} showAssignee={false} />
                ))}
              </ul>
            )}
          </Card>

          <Card title={t('dashboard.shared')} actions={<Link to="/checklists?assignee=unassigned">{t('dashboard.viewAll')}</Link>}>
            {data.shared.length === 0 ? (
              <EmptyState>{t('dashboard.sharedEmpty')}</EmptyState>
            ) : (
              <ul className="checklist-cards">
                {data.shared.map((c) => (
                  <ChecklistCard key={c.id} c={c} showAssignee={false} />
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="dashboard-grid__side">
          <Card title={t('dashboard.overdue')} className={data.overdue.length ? 'card--attention' : ''}>
            {data.overdue.length === 0 ? (
              <EmptyState icon={<CheckCircle2 size={28} />}>{t('dashboard.overdueEmpty')}</EmptyState>
            ) : (
              <ul className="compact-list">
                {data.overdue.map((c) => (
                  <li key={c.id}>
                    <Link to={`/checklists/${c.id}`}>{c.title}</Link>
                    <span className="compact-list__meta due--overdue">
                      {t('checklist.overdueSince', { date: formatDate(c.dueDate) })}
                      {canManage && ` · ${c.assigneeName ?? t('common.shared')}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={t('dashboard.upcoming')}>
            {data.upcoming.length === 0 ? (
              <EmptyState>{t('dashboard.upcomingEmpty')}</EmptyState>
            ) : (
              <ul className="compact-list">
                {data.upcoming.map((u) => (
                  <li key={`${u.templateId}-${u.date}`}>
                    <span>{u.title}</span>
                    <span className="compact-list__meta">
                      {formatDate(u.date)} · {u.assigneeName ?? t('common.shared')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={t('dashboard.recent')} actions={<Link to="/history">{t('dashboard.viewAll')}</Link>}>
            {data.recentlyCompleted.length === 0 ? (
              <EmptyState>{t('dashboard.recentEmpty')}</EmptyState>
            ) : (
              <ul className="compact-list">
                {data.recentlyCompleted.map((c) => (
                  <li key={c.id}>
                    <Link to={`/checklists/${c.id}`}>{c.title}</Link>
                    <span className="compact-list__meta">
                      {c.completedAt && t('checklist.completedOn', { date: formatDate(c.completedAt.slice(0, 10)), name: c.completedByName })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
