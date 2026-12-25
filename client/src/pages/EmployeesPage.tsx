import { Search, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, qs } from '../api/client.ts';
import type { Employee, Team } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { EmployeeTable } from '../components/employees.tsx';
import { Card, EmptyState, ErrorNotice, Loading, PageHeader, useLoader } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';

export function EmployeesPage() {
  const { t } = useI18n();
  const { user, isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const teamId = params.get('teamId') ?? '';
  const scope = params.get('scope') ?? 'all';
  // The search stays out of the page address, because browsers and proxies remember addresses.
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(text), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const teams = useLoader(() => api.get<Team[]>('/api/teams'), []);
  const { data, error, loading } = useLoader(() => api.get<Employee[]>(`/api/employees${qs({ q, teamId, scope })}`), [q, teamId, scope]);
  const setParam = (name: string, value: string) =>
    setParams((p) => {
      if (value) p.set(name, value);
      else p.delete(name);
      return p;
    });
  const scopes = ['all', ...(user?.role !== 'employee' && user?.employeeId ? ['reports'] : []), ...(isAdmin ? ['archived'] : [])] as ('all' | 'reports' | 'archived')[];

  return (
    <>
      <PageHeader
        title={t('employees.title')}
        actions={
          isAdmin && (
            <Link to="/employees/new" className="button button--primary">
              <UserPlus size={18} aria-hidden="true" /> {t('employees.add')}
            </Link>
          )
        }
      />
      <div className="filters">
        <div className="filters__row filters__row--wrap">
          <label className="search-input search-input--grow">
            <Search size={18} aria-hidden="true" />
            <span className="visually-hidden">{t('employees.search')}</span>
            <input type="search" placeholder={t('employees.search')} maxLength={100} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <select aria-label={t('field.teamId')} value={teamId} onChange={(e) => setParam('teamId', e.target.value)}>
            <option value="">{t('employees.allTeams')}</option>
            {(teams.data ?? []).map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
          {scopes.length > 1 && (
            <div className="segmented" role="group" aria-label={t('employees.scope')}>
              {scopes.map((s) => (
                <button key={s} type="button" aria-pressed={scope === s} onClick={() => setParam('scope', s === 'all' ? '' : s)}>
                  {t(`employees.scope.${s}`)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <ErrorNotice error={error ?? teams.error} />
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <p className="muted" role="status">
              {t('employees.count', { count: data.length })}
            </p>
            <Card className="table-card">{data.length === 0 ? <EmptyState>{t('employees.empty')}</EmptyState> : <EmployeeTable employees={data} />}</Card>
          </>
        )
      )}
    </>
  );
}
