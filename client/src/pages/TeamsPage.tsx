import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client.ts';
import type { Team } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { Card, ErrorNotice, Field, fieldErrors, Flash, Loading, PageHeader, useFlash, useLoader } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';

export function TeamsPage() {
  const { t } = useI18n();
  const { isAdmin } = useAuth();
  const { data, error: loadError, reload } = useLoader(() => api.get<Team[]>('/api/teams'), []);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash();

  const act = async (fn: () => Promise<unknown>, done?: () => void) => {
    setError(null);
    try {
      await fn();
      done?.();
      setFlash(t('common.saved'));
      await reload();
    } catch (err) {
      setError(err);
    }
  };
  const add = (e: FormEvent) => {
    e.preventDefault();
    void act(() => api.post('/api/teams', { name }), () => setName(''));
  };

  if (!data) return loadError ? <ErrorNotice error={loadError} /> : <Loading />;
  return (
    <>
      <PageHeader title={t('teams.title')} />
      <ErrorNotice error={error} />
      <Card>
        {data.length === 0 && <p className="muted">{t('teams.empty')}</p>}
        <ul className="compact-list">
          {data.map((team) => (
            <li key={team.id}>
              {editing?.id === team.id ? (
                <form
                  className="inline-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(() => api.put(`/api/teams/${team.id}`, { name: editing.name }), () => setEditing(null));
                  }}
                >
                  <input aria-label={t('teams.rename', { name: team.name })} required maxLength={80} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                  <button type="submit" className="button button--small button--primary">
                    {t('common.save')}
                  </button>
                  <button type="button" className="button button--small button--ghost" onClick={() => setEditing(null)}>
                    {t('common.cancel')}
                  </button>
                </form>
              ) : (
                <>
                  <span>
                    <Link to={`/employees?teamId=${team.id}`} className="table__primary">
                      {team.name}
                    </Link>
                    <span className="muted block small">{t('employees.count', { count: team.memberCount })}</span>
                  </span>
                  {isAdmin && (
                    <span className="row-tools">
                      <button type="button" className="button button--small" onClick={() => setEditing({ id: team.id, name: team.name })}>
                        {t('common.edit')}
                      </button>
                      <button
                        type="button"
                        className="button button--small button--danger-ghost"
                        onClick={() => window.confirm(t('teams.confirmDelete', { name: team.name })) && void act(() => api.delete(`/api/teams/${team.id}`))}
                      >
                        {t('common.delete')}
                      </button>
                    </span>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      </Card>
      {isAdmin && (
        <Card title={t('teams.add')}>
          <form className="inline-form inline-form--wrap" onSubmit={add} noValidate>
            <Field label={t('teams.name')} error={editing ? undefined : fieldErrors(error, t).name}>
              {(p) => <input {...p} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}
            </Field>
            <button type="submit" className="button">
              {t('teams.add')}
            </button>
            <Flash message={flash} />
          </form>
        </Card>
      )}
    </>
  );
}
