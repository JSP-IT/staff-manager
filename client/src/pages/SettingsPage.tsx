import { useState, type FormEvent } from 'react';
import { ApiError, api } from '../api/client.ts';
import { useAuth } from '../auth.tsx';
import { AbsenceTypesCard } from '../components/AbsenceTypesCard.tsx';
import { ExportCard, RetentionCard } from '../components/DataCards.tsx';
import { LanguageSwitch } from '../components/Layout.tsx';
import { Card, ErrorNotice, Field, fieldErrors, Flash, Notice, PageHeader, useFlash } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';
import { useTheme, type ThemeChoice } from '../theme.tsx';

export function SettingsPage() {
  const { t } = useI18n();
  const { user, isAdmin, status } = useAuth();
  const { theme, setTheme } = useTheme();
  return (
    <>
      <PageHeader title={t('settings.title')} subtitle={user && `${user.email} · ${t(`role.${user.role}`)}`} />
      {status?.isolated && <Notice kind="info">{t('settings.isolated')}</Notice>}
      <div className="settings-grid">
        <Card title={t('settings.appearance')}>
          <div className="field">
            <span className="field__label">{t('common.language')}</span>
            <LanguageSwitch />
          </div>
          <div className="field">
            <span className="field__label" id="theme-label">
              {t('common.theme')}
            </span>
            <div className="segmented" role="group" aria-labelledby="theme-label">
              {(['light', 'dark', 'system'] as ThemeChoice[]).map((th) => (
                <button key={th} type="button" aria-pressed={theme === th} onClick={() => setTheme(th)}>
                  {t(`theme.${th}`)}
                </button>
              ))}
            </div>
          </div>
        </Card>
        {status?.hasPassword ? (
          <PasswordCard />
        ) : (
          <Card title={t('settings.signIn')}>
            <p className="muted">{t('settings.ssoNote')}</p>
          </Card>
        )}
        {isAdmin && <OrganizationCard />}
        {isAdmin && <AbsenceTypesCard />}
        {isAdmin && <ExportCard />}
        {isAdmin && <RetentionCard />}
      </div>
    </>
  );
}

function PasswordCard() {
  const { t } = useI18n();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '' });
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash();
  const errors = fieldErrors(error, t);
  const wrong = error instanceof ApiError && error.code === 'wrong_password';

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/api/me/password', form);
      setForm({ currentPassword: '', newPassword: '' });
      setFlash(t('settings.passwordChanged'));
    } catch (err) {
      setError(err);
    }
  };
  return (
    <Card title={t('settings.password')}>
      <form onSubmit={save} noValidate>
        {!wrong && <ErrorNotice error={error} />}
        <Field label={t('settings.currentPassword')} error={wrong ? t('error.wrong_password') : errors.currentPassword}>
          {(p) => <input {...p} type="password" autoComplete="current-password" value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} />}
        </Field>
        <Field label={t('settings.newPassword')} hint={t('setup.passwordHint')} error={errors.newPassword}>
          {(p) => <input {...p} type="password" autoComplete="new-password" minLength={10} value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} />}
        </Field>
        <div className="form-actions">
          <Flash message={flash} />
          <button type="submit" className="button button--primary">
            {t('settings.password')}
          </button>
        </div>
      </form>
    </Card>
  );
}

function OrganizationCard() {
  const { t } = useI18n();
  const { status, refresh } = useAuth();
  const [name, setName] = useState(status?.organizationName ?? '');
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash();

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.put('/api/settings', { organizationName: name });
      await refresh();
      setFlash(t('common.saved'));
    } catch (err) {
      setError(err);
    }
  };
  return (
    <Card title={t('settings.organization')}>
      <form onSubmit={save} noValidate>
        <ErrorNotice error={error} />
        <Field label={t('settings.organizationName')} error={fieldErrors(error, t).organizationName}>
          {(p) => <input {...p} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <div className="form-actions">
          <Flash message={flash} />
          <button type="submit" className="button button--primary">
            {t('common.save')}
          </button>
        </div>
      </form>
    </Card>
  );
}
