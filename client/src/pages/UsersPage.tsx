import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client.ts';
import { ROLES, type Account, type Role } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { Card, ErrorNotice, Field, fieldErrors, Flash, Loading, Notice, PageHeader, useFlash, useLoader } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';

const NEW = { name: '', email: '', password: '', role: 'employee' as Role };

export function UsersPage() {
  const { t, locale } = useI18n();
  const { user: me, refresh, status } = useAuth();
  const localLogin = status?.localLogin !== false;
  const { data, error: loadError, reload } = useLoader(() => api.get<Account[]>('/api/users'), []);
  const [form, setForm] = useState(NEW);
  const [password, setPassword] = useState<{ id: number; value: string } | null>(null);
  const [error, setError] = useState<{ at: 'new' | 'list'; cause: unknown } | null>(null);
  const [flash, setFlash] = useFlash();
  const errors = fieldErrors(error?.at === 'new' ? error.cause : null, t);

  const act = async (at: 'new' | 'list', fn: () => Promise<unknown>, done?: () => void) => {
    setError(null);
    try {
      await fn();
      done?.();
      setFlash(t('common.saved'));
      await reload();
    } catch (cause) {
      setError({ at, cause });
    }
  };
  const change = (u: Account, body: object, done?: () => void) =>
    act('list', async () => {
      await api.patch(`/api/users/${u.id}`, body);
      if (u.id === me?.userId) await refresh();
    }, done);
  const create = (e: FormEvent) => {
    e.preventDefault();
    void act('new', () => api.post('/api/users', { ...form, locale }), () => setForm(NEW));
  };

  if (!data) return loadError ? <ErrorNotice error={loadError} /> : <Loading />;
  return (
    <>
      <PageHeader title={t('users.title')} subtitle={t('users.subtitle')} />
      <ErrorNotice error={error?.at === 'list' ? error.cause : null} />
      <Flash message={flash} />
      {status?.sso && <Notice kind="info">{t(localLogin ? 'users.sso' : 'users.ssoOnly')}</Notice>}
      <Card className="table-card">
        <table className="table table--responsive">
          <thead>
            <tr>
              <th scope="col">{t('field.name')}</th>
              <th scope="col">{t('users.role')}</th>
              <th scope="col">{t('users.status')}</th>
              <th scope="col">
                <span className="visually-hidden">{t('common.edit')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((u) => (
              <tr key={u.id} className={u.disabled ? 'row--muted' : ''}>
                <td data-label={t('field.name')}>
                  <span>
                    <strong>{u.name}</strong> {u.id === me?.userId && <span className="muted">({t('users.you')})</span>}
                    <span className="muted block small table__email">{u.email}</span>
                    {u.singleSignOn && status?.sso && <span className="muted block small">{t('users.singleSignOn')}</span>}
                    {!u.hasPassword && !status?.sso && <span className="muted block small">{t('users.noPassword')}</span>}
                    {u.employeeId && (
                      <Link to={`/employees/${u.employeeId}`} className="small">
                        {t('users.employee')}
                      </Link>
                    )}
                  </span>
                </td>
                <td data-label={t('users.role')}>
                  <select aria-label={`${t('users.role')}: ${u.name}`} value={u.role} onChange={(e) => void change(u, { role: e.target.value })}>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {t(`role.${r}`)}
                      </option>
                    ))}
                  </select>
                </td>
                <td data-label={t('users.status')}>
                  <span className={`badge ${u.disabled ? 'badge--cancelled' : 'badge--completed'}`}>{u.disabled ? t('users.disabled') : t('users.active')}</span>
                </td>
                <td className="table__actions">
                  <div>
                    {password?.id === u.id ? (
                      <form
                        className="inline-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void change(u, { password: password.value }, () => setPassword(null));
                        }}
                      >
                        <input
                          type="password"
                          aria-label={t('users.newPassword', { name: u.name })}
                          autoComplete="new-password"
                          minLength={10}
                          required
                          placeholder={t('settings.newPassword')}
                          value={password.value}
                          onChange={(e) => setPassword({ id: u.id, value: e.target.value })}
                        />
                        <button type="submit" className="button button--small button--primary">
                          {t('common.save')}
                        </button>
                        <button type="button" className="button button--small button--ghost" onClick={() => setPassword(null)}>
                          {t('common.cancel')}
                        </button>
                      </form>
                    ) : (
                      localLogin && (
                        <button type="button" className="button button--small" onClick={() => setPassword({ id: u.id, value: '' })}>
                          {t('users.resetPassword')}
                        </button>
                      )
                    )}
                    {u.id !== me?.userId && (
                      <button type="button" className="button button--small" onClick={() => void change(u, { disabled: !u.disabled })}>
                        {u.disabled ? t('users.enable') : t('users.disable')}
                      </button>
                    )}
                    {u.disabled && (
                      <button
                        type="button"
                        className="button button--small button--danger-ghost"
                        aria-label={`${t('common.delete')}: ${u.name}`}
                        onClick={() => window.confirm(t('users.confirmDelete', { name: u.name })) && void act('list', () => api.delete(`/api/users/${u.id}`))}
                      >
                        {t('common.delete')}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {localLogin && (
        <Card title={t('users.add')}>
          <ErrorNotice error={error?.at === 'new' ? error.cause : null} />
          <form onSubmit={create} noValidate>
            <div className="form-grid">
              <Field label={t('field.name')} error={errors.name}>
                {(p) => <input {...p} required autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
              </Field>
              <Field label={t('auth.email')} error={errors.email}>
                {(p) => <input {...p} type="email" required autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}
              </Field>
              <Field label={t('users.password')} hint={t('setup.passwordHint')} error={errors.password}>
                {(p) => <input {...p} type="password" required minLength={10} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />}
              </Field>
              <fieldset className="radio-group">
                <legend>{t('users.role')}</legend>
                {ROLES.map((r) => (
                  <label key={r} className="radio-option">
                    <input type="radio" name="new-role" checked={form.role === r} onChange={() => setForm({ ...form, role: r })} />
                    <span>
                      <strong>{t(`role.${r}`)}</strong>
                      <span className="muted block">{t(`role.${r}.help`)}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            </div>
            <div className="form-actions">
              <button type="submit" className="button button--primary">
                {t('users.add')}
              </button>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}
