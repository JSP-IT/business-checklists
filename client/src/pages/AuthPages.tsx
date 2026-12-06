import { useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, api, fieldErrors } from '../api/client.ts';
import { useAuth } from '../auth.tsx';
import { useI18n } from '../i18n/index.tsx';
import { LanguageSwitch } from '../components/Layout.tsx';
import { Logo } from '../components/Logo.tsx';
import { Field, Notice, errorMessage } from '../components/ui.tsx';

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

export function LoginPage() {
  const { t } = useI18n();
  const { refresh, sessionExpired } = useAuth();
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
      if (err instanceof ApiError && err.status === 401) setError(t('auth.invalid'));
      else if (err instanceof ApiError && err.status === 429) setError(t('auth.rateLimited'));
      else setError(errorMessage(err, t));
      setBusy(false);
    }
  };

  return (
    <AuthFrame title={t('auth.welcome')} text={t('auth.welcomeText')}>
      {sessionExpired && !error && <Notice kind="warning">{t('auth.sessionExpired')}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      <form onSubmit={submit} className="form" noValidate>
        <Field label={t('auth.email')}>
          {(p) => <input {...p} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label={t('auth.password')}>
          {(p) => (
            <input {...p} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          )}
        </Field>
        <button type="submit" className="button button--primary button--block" disabled={busy}>
          {busy ? t('auth.signingIn') : t('auth.signIn')}
        </button>
      </form>
    </AuthFrame>
  );
}

export function SetupPage() {
  const { t, locale } = useI18n();
  const { refresh } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', password: '', organizationName: '' });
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
      setErrors(fieldErrors(err));
      setError(err);
      setBusy(false);
    }
  };

  return (
    <AuthFrame title={t('setup.title')} text={t('setup.text')}>
      {error !== null && <Notice kind="error">{errorMessage(error, t)}</Notice>}
      <form onSubmit={submit} className="form" noValidate>
        <Field label={t('setup.organization')} hint={t('setup.organizationHint')} error={errors.organizationName} optional>
          {(p) => <input {...p} autoComplete="organization" value={form.organizationName} onChange={set('organizationName')} />}
        </Field>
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
