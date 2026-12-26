import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { ApiError, api, fieldErrors } from '../api/client.ts';
import { useAuth } from '../auth.tsx';
import { browser } from '../browser.ts';
import { useI18n } from '../i18n/index.tsx';
import { LanguageSwitch } from '../components/Layout.tsx';
import { Logo } from '../components/Logo.tsx';
import { Field, Loading, Notice, errorMessage } from '../components/ui.tsx';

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

/** Where single sign-on starts, returning to the page the person wanted (the server accepts only local paths). */
function useSsoLoginUrl(): string {
  const location = useLocation();
  return `/auth/oidc/login?next=${encodeURIComponent(location.pathname + location.search)}`;
}

/** The single sign-on button: a plain link, as sign-in leaves the app for the provider. */
function SsoButton({ providerName, primary }: { providerName: string | null; primary: boolean }) {
  const { t } = useI18n();
  return (
    <a href={useSsoLoginUrl()} className={`button button--block ${primary ? 'button--primary' : ''}`}>
      {providerName ? t('auth.ssoNamed', { name: providerName }) : t('auth.sso')}
    </a>
  );
}

export function LoginPage() {
  const { t } = useI18n();
  const { refresh, sessionExpired, status } = useAuth();
  const sso = status?.sso ?? null;
  const localLogin = status?.localLogin !== false;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ssoLoginUrl = useSsoLoginUrl();
  // With single sign-on only, go straight to the provider unless there is something to tell (the server leaves
  // ssoAuto off after sign-out and for a minute after the last time).
  const ssoAuto = status?.ssoAuto === true && sso !== null && !localLogin && !sessionExpired;

  useEffect(() => {
    if (ssoAuto) browser.assign(ssoLoginUrl);
  }, [ssoAuto, ssoLoginUrl]);

  if (ssoAuto) return <Loading />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/auth/login', { email, password });
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setError(t('auth.invalid'));
      else if (err instanceof ApiError && err.status === 429) setError(t('auth.rateLimited'));
      else setError(errorMessage(err, t));
      setBusy(false);
    }
  };

  return (
    <AuthFrame title={t('auth.welcome')} text={localLogin ? t('auth.welcomeText') : t('auth.ssoText')}>
      {sessionExpired && !error && <Notice kind="warning">{t('auth.sessionExpired')}</Notice>}
      {status?.signedOut && sso && !localLogin && !sessionExpired && <Notice kind="success">{t('auth.signedOut')}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {sso && <SsoButton providerName={sso.providerName} primary />}
      {sso && localLogin && <p className="auth__or">{t('auth.orPassword')}</p>}
      {localLogin && (
        <form onSubmit={submit} className="form" noValidate>
          <Field label={t('auth.email')}>
            {(p) => <input {...p} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />}
          </Field>
          <Field label={t('auth.password')}>
            {(p) => (
              <input {...p} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            )}
          </Field>
          <button type="submit" className={`button button--block ${sso ? '' : 'button--primary'}`} disabled={busy}>
            {busy ? t('auth.signingIn') : t('auth.signIn')}
          </button>
        </form>
      )}
    </AuthFrame>
  );
}

export function SetupPage() {
  const { t, locale } = useI18n();
  const { refresh, status } = useAuth();
  const needsCode = Boolean(status?.setupCode);
  const [form, setForm] = useState({ name: '', email: '', password: '', organizationName: '', code: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/setup', { ...form, locale });
      await refresh();
    } catch (err) {
      setErrors(err instanceof ApiError && err.code === 'wrong_setup_code' ? { code: t('setup.wrongCode') } : fieldErrors(err));
      setError(err);
      setBusy(false);
    }
  };

  return (
    <AuthFrame title={t('setup.title')} text={t(needsCode ? 'setup.textAgain' : 'setup.text')}>
      {error !== null && <Notice kind="error">{error instanceof ApiError && error.status === 429 ? t('auth.rateLimited') : errors.code ? t('common.fixErrors') : errorMessage(error, t)}</Notice>}
      <form onSubmit={submit} className="form" noValidate>
        {needsCode ? (
          <Field label={t('setup.code')} hint={t('setup.codeHint')} error={errors.code}>
            {(p) => <input {...p} autoComplete="off" spellCheck={false} required value={form.code} onChange={set('code')} />}
          </Field>
        ) : (
          <Field label={t('setup.organization')} hint={t('setup.organizationHint')} error={errors.organizationName} optional>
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
