import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { ApiError, api, browser } from '../api/client.ts';
import { useAuth } from '../auth.tsx';
import { LanguageSwitch } from '../components/Layout.tsx';
import { Logo } from '../components/Logo.tsx';
import { errorMessage, Field, fieldErrors, Loading, Notice } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';

function AuthFrame({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="auth">
      <div className="auth__aside" aria-hidden="true">
        <div className="auth__aside-inner">
          <Logo size={56} />
          <p className="auth__product">{t('app.name')}</p>
          <p className="auth__tagline">{t('app.tagline')}</p>
        </div>
      </div>
      <main className="auth__main" id="main">
        <div className="auth__lang">
          <LanguageSwitch />
        </div>
        <div className="auth__panel">
          <div className="auth__mobile-brand" aria-hidden="true">
            <Logo size={40} />
          </div>
          <h1>{title}</h1>
          <p className="auth__text">{text}</p>
          {children}
        </div>
      </main>
    </div>
  );
}

/** Where single sign-on begins. It comes back to the page that the person wanted. */
function useSsoAddress(): string {
  const { pathname, search } = useLocation();
  return `/auth/oidc/login?next=${encodeURIComponent(pathname + search)}`;
}

function SsoButton() {
  const { t } = useI18n();
  const { status } = useAuth();
  const address = useSsoAddress();
  const name = status?.sso?.providerName;
  return (
    <a href={address} className="button button--primary button--block">
      {name ? t('auth.ssoNamed', { name }) : t('auth.sso')}
    </a>
  );
}

export function LoginPage() {
  const { t } = useI18n();
  const { status, sessionExpired } = useAuth();
  const address = useSsoAddress();
  const ssoAuto = Boolean(status?.ssoAuto);
  useEffect(() => {
    if (ssoAuto) browser.go(address);
  }, [ssoAuto, address]);

  if (ssoAuto) return <Loading />;
  const localLogin = status?.localLogin !== false;
  return (
    <AuthFrame title={t('auth.welcome')} text={localLogin ? t('auth.welcomeText') : t('auth.ssoText')}>
      {sessionExpired && <Notice kind="warning">{t('auth.sessionExpired')}</Notice>}
      {status?.signedOut && !sessionExpired && <Notice kind="success">{t('auth.signedOut')}</Notice>}
      {status?.sso && <SsoButton />}
      {status?.sso && localLogin && <p className="auth__or">{t('auth.orPassword')}</p>}
      {localLogin && <PasswordForm />}
    </AuthFrame>
  );
}

function PasswordForm() {
  const { t } = useI18n();
  const { refresh, status } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/auth/login', { email, password });
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? t('auth.invalid') : errorMessage(err, t));
      setBusy(false);
    }
  };

  return (
    <>
      {error && <Notice kind="error">{error}</Notice>}
      <form onSubmit={submit} className="form" noValidate>
        <Field label={t('auth.email')}>
          {(p) => <input {...p} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label={t('auth.password')}>
          {(p) => <input {...p} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <button type="submit" className={`button button--block ${status?.sso ? '' : 'button--primary'}`} disabled={busy}>
          {busy ? t('auth.signingIn') : t('auth.signIn')}
        </button>
      </form>
    </>
  );
}

export function SetupPage() {
  const { t, locale } = useI18n();
  const { refresh, status } = useAuth();
  const needsCode = Boolean(status?.setupCode);
  const [form, setForm] = useState({ name: '', email: '', password: '', organizationName: '', code: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(error, t);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/setup', { ...form, locale });
      await refresh();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <AuthFrame title={t('setup.title')} text={t(needsCode ? 'setup.textAgain' : 'setup.text')}>
      {status?.sso && (
        <>
          <SsoButton />
          <p className="auth__or">{t('auth.orPassword')}</p>
        </>
      )}
      {error !== null && <Notice kind="error">{errorMessage(error, t)}</Notice>}
      <form onSubmit={submit} className="form" noValidate>
        {needsCode ? (
          <Field label={t('setup.code')} hint={t('setup.codeHint')} error={errors.code}>
            {(p) => <input {...p} autoComplete="off" required value={form.code} onChange={set('code')} />}
          </Field>
        ) : (
          <Field label={t('settings.organizationName')} error={errors.organizationName} optional>
            {(p) => <input {...p} autoComplete="organization" value={form.organizationName} onChange={set('organizationName')} />}
          </Field>
        )}
        <Field label={t('setup.name')} error={errors.name}>
          {(p) => <input {...p} autoComplete="name" required value={form.name} onChange={set('name')} />}
        </Field>
        <Field label={t('auth.email')} error={errors.email}>
          {(p) => <input {...p} type="email" autoComplete="username" required value={form.email} onChange={set('email')} />}
        </Field>
        <Field label={t('auth.password')} hint={t('setup.passwordHint')} error={errors.password}>
          {(p) => <input {...p} type="password" autoComplete="new-password" required minLength={10} value={form.password} onChange={set('password')} />}
        </Field>
        <button type="submit" className="button button--primary button--block" disabled={busy}>
          {busy ? t('common.saving') : t('setup.submit')}
        </button>
      </form>
    </AuthFrame>
  );
}
