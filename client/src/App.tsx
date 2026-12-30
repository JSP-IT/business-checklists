import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth.tsx';
import { useI18n } from './i18n/index.tsx';
import { Layout } from './components/Layout.tsx';
import { Loading, PageHeader } from './components/ui.tsx';
import { LoginPage, SetupPage } from './pages/AuthPages.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { ChecklistsPage, NewChecklistPage } from './pages/ChecklistsPage.tsx';
import { ChecklistPage } from './pages/ChecklistPage.tsx';
import { ImportTasksPage } from './pages/ImportTasksPage.tsx';
import { HistoryPage } from './pages/HistoryPage.tsx';
import { TemplateEditPage, TemplatesPage } from './pages/TemplatesPage.tsx';
import { SettingsPage, UsersPage } from './pages/AdminPages.tsx';

function NotFound() {
  const { t } = useI18n();
  return (
    <>
      <PageHeader title={t('notFound.title')} subtitle={t('notFound.text')} />
      <Link to="/" className="button">
        {t('nav.dashboard')}
      </Link>
    </>
  );
}

export function AppRoutes() {
  const { status, user, canManage, isAdmin } = useAuth();
  if (!status) return <Loading />;
  if (status.setupRequired) return <SetupPage />;
  if (!user) return <LoginPage />;
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/checklists" element={<ChecklistsPage />} />
        <Route path="/checklists/new" element={<NewChecklistPage />} />
        <Route path="/checklists/import" element={<ImportTasksPage />} />
        <Route path="/checklists/:id" element={<ChecklistPage />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/templates" element={<TemplatesPage />} />
        <Route path="/templates/new" element={canManage ? <TemplateEditPage /> : <Navigate to="/templates" replace />} />
        <Route path="/templates/:id" element={<TemplateEditPage />} />
        <Route path="/users" element={isAdmin ? <UsersPage /> : <Navigate to="/" replace />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Layout>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
