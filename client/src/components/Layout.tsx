import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { ArrowLeft, History, LayoutTemplate, ListChecks, LogOut, Menu, Settings, Sun, Users, X } from 'lucide-react';
import { useAuth } from '../auth.tsx';
import { useI18n } from '../i18n/index.tsx';
import { Logo } from './Logo.tsx';
import { SuiteBanners, SuiteBarAnnouncer, SuiteBell, useSuiteBar } from './SuiteBar.tsx';

export function LanguageSwitch() {
  const { locale, t } = useI18n();
  const { setLocale } = useAuth();
  return (
    <div className="segmented segmented--small" role="group" aria-label={t('common.language')}>
      {(['fi', 'en'] as const).map((l) => (
        <button key={l} type="button" aria-pressed={locale === l} onClick={() => void setLocale(l)} lang={l}>
          {l === 'fi' ? 'Suomi' : 'English'}
        </button>
      ))}
    </div>
  );
}

function IsolatedBadge() {
  const { t } = useI18n();
  return (
    <span className="badge badge--isolated" title={t('settings.isolated')}>
      {t('app.isolated')}
    </span>
  );
}

/**
 * The link back to the suite: first in the sidebar, and on small screens in the top bar, never only behind the menu. The
 * styles choose between the two texts by the width; the accessible name is always the whole one.
 */
function SuiteLink({ url }: { url: string }) {
  const { t } = useI18n();
  return (
    <a className="suite-link" href={`${url}/`} aria-label={t('nav.suite')}>
      <ArrowLeft size={16} aria-hidden="true" />
      <span className="suite-link__full">{t('nav.suite')}</span>
      <span className="suite-link__short">{t('nav.suiteShort')}</span>
    </a>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { t, locale } = useI18n();
  const { user, isAdmin, signOut, status } = useAuth();
  // The suite bar only with SUITE_URL and single sign-on; the bell and banners appear only after a usable answer.
  const suite = useSuiteBar(Boolean(status?.suiteUrl && status.suiteBar && user), locale);
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const menuButton = useRef<HTMLButtonElement>(null);

  // Close the mobile menu on navigation.
  useEffect(() => setOpen(false), [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        menuButton.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const links = [
    { to: '/', label: t('nav.dashboard'), icon: <Sun size={18} />, end: true },
    { to: '/checklists', label: t('nav.checklists'), icon: <ListChecks size={18} /> },
    { to: '/history', label: t('nav.history'), icon: <History size={18} /> },
    { to: '/templates', label: t('nav.templates'), icon: <LayoutTemplate size={18} /> },
    ...(isAdmin ? [{ to: '/users', label: t('nav.users'), icon: <Users size={18} /> }] : []),
    { to: '/settings', label: t('nav.settings'), icon: <Settings size={18} /> },
  ];

  return (
    <div className={`shell ${open ? 'shell--menu-open' : ''}`}>
      <a className="skip-link" href="#main">
        {t('app.skip')}
      </a>
      <header className="topbar">
        <button
          ref={menuButton}
          type="button"
          className="icon-button topbar__menu"
          aria-expanded={open}
          aria-controls="sidebar"
          aria-label={open ? t('nav.closeMenu') : t('nav.openMenu')}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? <X size={22} /> : <Menu size={22} />}
        </button>
        {status?.suiteUrl && <SuiteLink url={status.suiteUrl} />}
        <span className="topbar__brand">
          <Logo size={26} /> {t('app.name')}
        </span>
        {status?.isolated && <IsolatedBadge />}
        {suite.bar && <SuiteBell bar={suite.bar} className="topbar__bell" />}
      </header>
      <aside id="sidebar" className="sidebar">
        {status?.suiteUrl && (
          <div className="sidebar__suite-row">
            <SuiteLink url={status.suiteUrl} />
            {suite.bar && <SuiteBell bar={suite.bar} />}
          </div>
        )}
        <div className="sidebar__brand">
          <Logo size={34} />
          <div>
            <div className="sidebar__name">{t('app.name')}</div>
            {status?.organizationName && <div className="sidebar__org">{status.organizationName}</div>}
            {status?.isolated && <IsolatedBadge />}
          </div>
        </div>
        <nav aria-label={t('nav.main')}>
          <ul className="nav">
            {links.map((l) => (
              <li key={l.to}>
                <NavLink to={l.to} end={l.end} className={({ isActive }) => `nav__link ${isActive ? 'nav__link--active' : ''}`}>
                  <span aria-hidden="true">{l.icon}</span>
                  {l.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="sidebar__footer">
          <LanguageSwitch />
          {user && (
            <div className="sidebar__user">
              <span className="avatar" aria-hidden="true">
                {user.name
                  .split(/\s+/)
                  .map((p) => p[0])
                  .slice(0, 2)
                  .join('')
                  .toUpperCase()}
              </span>
              <span className="sidebar__user-text">
                <span className="sidebar__user-name">{user.name}</span>
                <span className="sidebar__user-role">{t(`role.${user.role}`)}</span>
              </span>
              <button type="button" className="icon-button" onClick={() => void signOut()} aria-label={t('nav.signOut')} title={t('nav.signOut')}>
                <LogOut size={18} />
              </button>
            </div>
          )}
        </div>
      </aside>
      <div className="scrim" aria-hidden="true" onClick={() => setOpen(false)} />
      <main id="main" className="main" tabIndex={-1}>
        <SuiteBanners messages={suite.messages} onDismiss={suite.dismiss} />
        {children}
      </main>
      <SuiteBarAnnouncer text={suite.announcement} />
    </div>
  );
}
