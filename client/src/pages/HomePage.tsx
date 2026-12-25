import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client.ts';
import type { Employee, EmployeeDetails, PendingAbsence } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { PersonExportButton } from '../components/DataCards.tsx';
import { EmployeeFacts, EmployeeTable, EmploymentText } from '../components/employees.tsx';
import { Card, ErrorNotice, Loading, Notice, PageHeader, useLoader } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';

export function HomePage() {
  const { t } = useI18n();
  const { user, isAdmin } = useAuth();
  const employeeId = user?.employeeId ?? null;
  const { data, error } = useLoader(async () => {
    if (employeeId === null) return { me: null, reports: [] };
    const [me, reports] = await Promise.all([api.get<EmployeeDetails>(`/api/employees/${employeeId}`), api.get<Employee[]>('/api/employees?scope=reports')]);
    return { me, reports };
  }, [employeeId]);

  const pending = useLoader(() => (user?.role === 'employee' ? Promise.resolve([]) : api.get<PendingAbsence[]>('/api/absences/pending')), [user?.role]);

  const [exportError, setExportError] = useState<unknown>(null);

  if (!data) return error ? <ErrorNotice error={error} /> : <Loading />;
  const { me, reports } = data;
  return (
    <>
      <PageHeader title={t('home.title', { name: user?.name.split(' ')[0] ?? '' })} />
      {(pending.data?.length ?? 0) > 0 && (
        <Notice kind="warning">
          <Link to="/approvals">{t('home.pending', { count: pending.data!.length })}</Link>
        </Notice>
      )}
      {!me && <Notice>{t(isAdmin ? 'home.notLinkedAdmin' : 'home.notLinked')}</Notice>}
      {me && (
        <div className="settings-grid">
          <Card
            title={t('home.details')}
            actions={
              <Link to={`/employees/${me.id}/edit`} className="button button--small">
                {t('common.edit')}
              </Link>
            }
          >
            <EmployeeFacts employee={me} />
            <ErrorNotice error={exportError} />
            <div className="card__footer">
              <PersonExportButton employeeId={me.id} onError={setExportError} small />
            </div>
          </Card>
          <Card title={t('employment.title')}>
            {me.employments?.length ? (
              <ul className="compact-list">
                {me.employments.map((e) => (
                  <li key={e.id}>
                    <EmploymentText employment={e} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">{t('employment.empty')}</p>
            )}
            <p className="muted small">{t('home.corrections')}</p>
          </Card>
        </div>
      )}
      {user?.role !== 'employee' && reports.length > 0 && (
        <Card title={t('home.reports')} className="table-card">
          <EmployeeTable employees={reports} />
        </Card>
      )}
    </>
  );
}
