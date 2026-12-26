import { useState, type FormEvent } from 'react';
import { ApiError, api, fieldErrors } from '../api/client.ts';
import { CATEGORY_COLORS, type Category, type CategoryColor, type ManagedUser, type Role } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { useI18n } from '../i18n/index.tsx';
import { useTheme, type ThemeChoice } from '../theme.tsx';
import { LanguageSwitch } from '../components/Layout.tsx';
import { Card, ErrorNotice, Field, Flash, Loading, Notice, PageHeader, useFlash, useLoader } from '../components/ui.tsx';

const ROLES: Role[] = ['employee', 'manager', 'admin'];

export function UsersPage() {
  const { t } = useI18n();
  const { user: me, status } = useAuth();
  // With single sign-on the provider decides roles; with single sign-on only it also manages people and passwords.
  const sso = Boolean(status?.sso);
  const localLogin = status?.localLogin !== false;
  const { data, error: loadError, loading, reload } = useLoader(() => api.get<ManagedUser[]>('/api/users'), []);
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'employee' as Role });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash();

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await reload();
      return true;
    } catch (err) {
      setError(err);
      return false;
    }
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    setError(null);
    try {
      await api.post('/api/users', form);
      await reload();
      setForm({ name: '', email: '', password: '', role: 'employee' });
      setFlash(t('users.created'));
    } catch (err) {
      setError(err);
      setErrors(fieldErrors(err));
    }
  };

  const [resetFor, setResetFor] = useState<number | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const savePassword = async (e: FormEvent, u: ManagedUser) => {
    e.preventDefault();
    if (await act(() => api.patch(`/api/users/${u.id}`, { password: newPassword }))) {
      setResetFor(null);
      setNewPassword('');
      setFlash(t('common.saved'));
    }
  };

  if (loading && !data) return <Loading />;

  return (
    <>
      <PageHeader title={t('users.title')} />
      {!localLogin && <Notice kind="info">{t('users.ssoManaged')}</Notice>}
      <ErrorNotice error={error ?? loadError} />
      <Flash message={flash} />
      <Card className="table-card">
        <table className="table table--responsive">
          <thead>
            <tr>
              <th scope="col">{t('users.name')}</th>
              <th scope="col">{t('users.email')}</th>
              <th scope="col">{t('users.role')}</th>
              <th scope="col">{t('users.status')}</th>
              <th scope="col">
                <span className="visually-hidden">{t('common.edit')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {(data ?? []).map((u) => (
              <tr key={u.id} className={u.disabled ? 'row--muted' : ''}>
                <td data-label={t('users.name')}>
                  <strong>{u.name}</strong> {u.id === me?.id && <span className="muted">({t('users.you')})</span>}
                </td>
                <td data-label={t('users.email')} className="table__email">
                  {u.email}
                </td>
                <td data-label={t('users.role')}>
                  <select
                    aria-label={`${t('users.role')}: ${u.name}`}
                    aria-describedby={sso ? `role-sso-${u.id}` : undefined}
                    value={u.role}
                    onChange={(e) => void act(() => api.patch(`/api/users/${u.id}`, { role: e.target.value }))}
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {t(`role.${r}`)}
                      </option>
                    ))}
                  </select>
                  {sso && (
                    <span id={`role-sso-${u.id}`} className="muted block small">
                      {t('users.roleSso')}
                    </span>
                  )}
                </td>
                <td data-label={t('users.status')}>
                  <span className={`badge ${u.disabled ? 'badge--archived' : 'badge--completed'}`}>{u.disabled ? t('users.disabled') : t('users.active')}</span>
                </td>
                <td className="table__actions">
                  {!localLogin ? null : resetFor === u.id ? (
                    <form className="inline-form" onSubmit={(e) => void savePassword(e, u)}>
                      <label htmlFor={`pw-${u.id}`} className="visually-hidden">
                        {t('users.newPassword', { name: u.name })}
                      </label>
                      <input
                        id={`pw-${u.id}`}
                        type="password"
                        autoComplete="new-password"
                        minLength={10}
                        required
                        placeholder={t('settings.newPassword')}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                      />
                      <button type="submit" className="button button--small button--primary">
                        {t('common.save')}
                      </button>
                      <button type="button" className="button button--small button--ghost" onClick={() => setResetFor(null)}>
                        {t('common.cancel')}
                      </button>
                    </form>
                  ) : (
                    <button type="button" className="button button--small" onClick={() => { setResetFor(u.id); setNewPassword(''); }}>
                      {t('users.resetPassword')}
                    </button>
                  )}
                  {u.id !== me?.id && (
                    <button type="button" className="button button--small" onClick={() => void act(() => api.patch(`/api/users/${u.id}`, { disabled: !u.disabled }))}>
                      {u.disabled ? t('users.enable') : t('users.disable')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {localLogin && (
        <Card title={t('users.add')}>
          <form onSubmit={create} noValidate>
            <div className="form-grid">
              <Field label={t('users.name')} error={errors.name}>
                {(p) => <input {...p} required autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
              </Field>
              <Field label={t('users.email')} error={errors.email}>
                {(p) => <input {...p} type="email" required autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}
              </Field>
              <Field label={t('users.password')} hint={t('setup.passwordHint')} error={errors.password}>
                {(p) => (
                  <input {...p} type="password" required minLength={10} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
                )}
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
              <Flash message={flash} />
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

export function SettingsPage() {
  const { t } = useI18n();
  const { user, isAdmin, canManage, refresh, status } = useAuth();
  const { theme, setTheme } = useTheme();
  const [name, setName] = useState(user?.name ?? '');
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [pwError, setPwError] = useState<unknown>(null);
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash();
  const [pwFlash, setPwFlash] = useFlash();
  const [orgFlash, setOrgFlash] = useFlash();
  const { data: settings, setData: setSettings } = useLoader(() => api.get<{ organizationName: string }>('/api/settings'), []);

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.patch('/api/me', { name });
      await refresh();
      setFlash(t('common.saved'));
    } catch (err) {
      setError(err);
    }
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwErrors({});
    try {
      await api.post('/api/me/password', pw);
      setPw({ currentPassword: '', newPassword: '' });
      setPwFlash(t('settings.passwordChanged'));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'wrong_password') setPwErrors({ currentPassword: t('settings.wrongPassword') });
      else {
        setPwErrors(fieldErrors(err));
        setPwError(err);
      }
    }
  };

  const saveOrg = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      setSettings(await api.put<{ organizationName: string }>('/api/settings', { organizationName: settings?.organizationName ?? '' }));
      await refresh();
      setOrgFlash(t('common.saved'));
    } catch (err) {
      setError(err);
    }
  };

  return (
    <>
      <PageHeader title={t('settings.title')} />
      {status?.isolated && <Notice kind="info">{t('settings.isolated')}</Notice>}
      <ErrorNotice error={error} />
      <div className="settings-grid">
        <Card title={t('settings.profile')}>
          <form onSubmit={saveProfile} noValidate>
            <Field label={t('users.name')}>{(p) => <input {...p} required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            <p className="muted">
              {user?.email} · {user && t(`role.${user.role}`)}
            </p>
            <div className="form-actions">
              <Flash message={flash} />
              <button type="submit" className="button button--primary">
                {t('common.save')}
              </button>
            </div>
          </form>
        </Card>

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

        {status?.canChangePassword === false ? (
          status.sso && (
            <Card title={t('settings.signIn')}>
              <p className="muted">{t('settings.ssoNote')}</p>
            </Card>
          )
        ) : (
          <Card title={t('settings.password')}>
            <form onSubmit={changePassword} noValidate>
              {pwError !== null && <ErrorNotice error={pwError} />}
              <Field label={t('settings.currentPassword')} error={pwErrors.currentPassword}>
                {(p) => <input {...p} type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />}
              </Field>
              <Field label={t('settings.newPassword')} hint={t('setup.passwordHint')} error={pwErrors.newPassword}>
                {(p) => <input {...p} type="password" autoComplete="new-password" minLength={10} value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />}
              </Field>
              <div className="form-actions">
                <Flash message={pwFlash} />
                <button type="submit" className="button button--primary">
                  {t('settings.password')}
                </button>
              </div>
            </form>
          </Card>
        )}

        {canManage && <CategoriesCard />}

        {isAdmin && settings && (
          <Card title={t('settings.organization')}>
            <form onSubmit={saveOrg} noValidate>
              <Field label={t('settings.organizationName')} hint={t('settings.organizationHint')}>
                {(p) => <input {...p} maxLength={160} value={settings.organizationName} onChange={(e) => setSettings({ organizationName: e.target.value })} />}
              </Field>
              <div className="form-actions">
                <Flash message={orgFlash} />
                <button type="submit" className="button button--primary">
                  {t('common.save')}
                </button>
              </div>
            </form>
          </Card>
        )}
      </div>
      {!isAdmin && <Notice kind="info">{t(`role.${user?.role ?? 'employee'}.help`)}</Notice>}
    </>
  );
}

function CategoriesCard() {
  const { t } = useI18n();
  const { data, error: loadError, reload } = useLoader(() => api.get<Category[]>('/api/categories'), []);
  const [form, setForm] = useState<{ name: string; color: CategoryColor }>({ name: '', color: 'teal' });
  const [editing, setEditing] = useState<{ id: number; name: string; color: CategoryColor } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash();

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    setErrors({});
    try {
      await fn();
      await reload();
      setFlash(t('common.saved'));
      return true;
    } catch (err) {
      setError(err);
      setErrors(fieldErrors(err));
      return false;
    }
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (await act(() => api.post('/api/categories', form))) setForm({ name: '', color: form.color });
  };

  return (
    <Card title={t('categories.title')}>
      <p className="muted">{t('categories.hint')}</p>
      <ErrorNotice error={error ?? loadError} />
      {data && data.length === 0 && <p className="muted">{t('categories.empty')}</p>}
      <ul className="category-list">
        {(data ?? []).map((c) =>
          editing?.id === c.id ? (
            <li key={c.id}>
              <form
                className="inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(() => api.put(`/api/categories/${c.id}`, { name: editing.name, color: editing.color })).then((ok) => ok && setEditing(null));
                }}
              >
                <input aria-label={t('categories.rename', { name: c.name })} required maxLength={80} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                <select aria-label={t('categories.color')} value={editing.color} onChange={(e) => setEditing({ ...editing, color: e.target.value as CategoryColor })}>
                  {CATEGORY_COLORS.map((col) => (
                    <option key={col} value={col}>
                      {t(`color.${col}`)}
                    </option>
                  ))}
                </select>
                <button type="submit" className="button button--small button--primary">
                  {t('common.save')}
                </button>
                <button type="button" className="button button--small button--ghost" onClick={() => setEditing(null)}>
                  {t('common.cancel')}
                </button>
              </form>
            </li>
          ) : (
            <li key={c.id} className="category-list__row">
              <span className={`chip chip--${c.color}`}>{c.name}</span>
              <span className="muted small">{t('categories.templates', { count: c.templateCount })}</span>
              <span className="row-tools">
                <button type="button" className="button button--small" onClick={() => setEditing({ id: c.id, name: c.name, color: c.color })}>
                  {t('common.edit')}
                </button>
                <button
                  type="button"
                  className="button button--small button--danger-ghost"
                  onClick={() => window.confirm(t('categories.confirmDelete', { name: c.name })) && void act(() => api.delete(`/api/categories/${c.id}`))}
                >
                  {t('common.delete')}
                </button>
              </span>
            </li>
          ),
        )}
      </ul>
      <form className="inline-form inline-form--wrap" onSubmit={add} noValidate>
        <Field label={t('categories.name')} error={errors.name}>
          {(p) => <input {...p} required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
        </Field>
        <Field label={t('categories.color')}>
          {(p) => (
            <select {...p} value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value as CategoryColor })}>
              {CATEGORY_COLORS.map((c) => (
                <option key={c} value={c}>
                  {t(`color.${c}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <button type="submit" className="button">
          {t('categories.add')}
        </button>
        <Flash message={flash} />
      </form>
    </Card>
  );
}
