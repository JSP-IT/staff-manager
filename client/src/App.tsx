import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth.tsx';
import { Layout } from './components/Layout.tsx';
import { Loading, Notice, PageHeader } from './components/ui.tsx';
import { useI18n } from './i18n/index.tsx';
import { AbsencesPage } from './pages/AbsencesPage.tsx';
import { ApprovalsPage } from './pages/ApprovalsPage.tsx';
import { AuditPage } from './pages/AuditPage.tsx';
import { LoginPage, SetupPage } from './pages/AuthPages.tsx';
import { EmployeeEditPage } from './pages/EmployeeEditPage.tsx';
import { EmployeePage } from './pages/EmployeePage.tsx';
import { EmployeesPage } from './pages/EmployeesPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { TeamsPage } from './pages/TeamsPage.tsx';
import { UsersPage } from './pages/UsersPage.tsx';

function NotFound() {
  const { t } = useI18n();
  return (
    <>
      <PageHeader title={t('notFound.title')} subtitle={t('notFound.text')} />
      <Link to="/" className="button">
        {t('nav.home')}
      </Link>
    </>
  );
}

function Unreachable() {
  const { t } = useI18n();
  const { refresh } = useAuth();
  return (
    <main className="main">
      <Notice kind="error">{t('common.networkError')}</Notice>
      <button type="button" className="button" onClick={() => void refresh()}>
        {t('common.retry')}
      </button>
    </main>
  );
}

export function AppRoutes() {
  const { status, user, failed, isAdmin } = useAuth();
  if (!status) return failed ? <Unreachable /> : <Loading />;
  if (status.setupRequired) return <SetupPage />;
  if (!user) return <LoginPage />;
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/employees" element={<EmployeesPage />} />
        <Route path="/employees/new" element={isAdmin ? <EmployeeEditPage /> : <Navigate to="/employees" replace />} />
        <Route path="/employees/:id" element={<EmployeePage />} />
        <Route path="/employees/:id/edit" element={<EmployeeEditPage />} />
        <Route path="/absences" element={<AbsencesPage />} />
        <Route path="/approvals" element={user.role === 'employee' ? <Navigate to="/absences" replace /> : <ApprovalsPage />} />
        <Route path="/teams" element={<TeamsPage />} />
        <Route path="/users" element={isAdmin ? <UsersPage /> : <Navigate to="/" replace />} />
        <Route path="/audit" element={isAdmin ? <AuditPage /> : <Navigate to="/" replace />} />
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
