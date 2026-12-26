// The suite bar of JSP-IT Business Suite: a bell with the person's unread notifications next to the link back to the
// dashboard, and the administrators' messages as banners at the top of the page. The page asks this app's own server
// (/api/suite-bar), which asks the dashboard with the person's token; the browser never gets the token. On any error
// nothing is shown, and the link back to the dashboard stays as it is. Texts are rendered as plain text.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, ExternalLink, X } from 'lucide-react';
import { api } from '../api/client.ts';
import { useAuth } from '../auth.tsx';
import type { SuiteBarMessage, SuiteBarState } from '../api/types.ts';
import { useI18n } from '../i18n/index.tsx';

/** The page waits at most this long for the bar. */
export const SUITE_BAR_TIMEOUT_MS = 3_000;
/** The count is asked again this often while the page is open and visible. */
export const SUITE_BAR_REFRESH_MS = 5 * 60_000;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** True for an absolute http(s) address; nothing else is ever linked. */
export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/** The bar from the server's answer, checked once more; null when it is not usable. */
export function checkSuiteBar(body: unknown): SuiteBarState | null {
  if (!isRecord(body)) return null;
  const { unread, unreadText, panelUrl } = body;
  if (typeof unread !== 'number' || !Number.isSafeInteger(unread) || unread < 0) return null;
  if (typeof unreadText !== 'string' || typeof panelUrl !== 'string' || !isHttpUrl(panelUrl)) return null;
  const messages: SuiteBarMessage[] = [];
  for (const m of Array.isArray(body.messages) ? body.messages.slice(0, 10) : []) {
    if (!isRecord(m) || typeof m.id !== 'number' || !Number.isSafeInteger(m.id) || m.id <= 0) continue;
    if (typeof m.text !== 'string' || !m.text.trim()) continue;
    const link = typeof m.link === 'string' && isHttpUrl(m.link) ? m.link : null;
    messages.push({ id: m.id, severity: m.severity === 'warning' ? 'warning' : 'info', text: m.text, link });
  }
  const language = body.language === 'fi' || body.language === 'en' ? { language: body.language } as const : {};
  return { unread, unreadText: unreadText.slice(0, 40), complete: body.complete !== false, panelUrl, messages, ...language };
}

/** Asks this app's server for the bar, waiting at most 3 seconds. Null on anything but a usable 200. */
export async function loadSuiteBar(): Promise<SuiteBarState | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SUITE_BAR_TIMEOUT_MS);
  try {
    const res = await fetch('/api/suite-bar', {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      signal: controller.signal,
    });
    if (res.status !== 200) return null;
    return checkSuiteBar(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The bar while `enabled` (SUITE_URL with single sign-on): asked after the page has appeared, again every five minutes
 * while the tab is visible, and again when the language changes. `announcement` is the count in words when it grew
 * while the page was open, for a polite live region. The page takes the language that the person has chosen in the suite;
 * the texts change in place, so nothing typed is lost.
 */
export function useSuiteBar(enabled: boolean, locale: string) {
  const { setLocale, localeSaved } = useAuth();
  const [bar, setBar] = useState<SuiteBarState | null>(null);
  const [dismissed, setDismissed] = useState<number[]>([]);
  const [announcement, setAnnouncement] = useState('');
  const lastUnread = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    const load = async () => {
      // A language chosen here goes to the dashboard first. An answer asked before a new choice does not turn it back.
      const saved = localeSaved();
      await saved;
      if (!active) return;
      const next = await loadSuiteBar();
      if (!active) return;
      if (next?.language && next.language !== locale && localeSaved() === saved) void setLocale(next.language, true);
      if (next) {
        if (lastUnread.current !== null && next.unread > lastUnread.current) setAnnouncement(next.unreadText);
        lastUnread.current = next.unread;
      }
      setBar(next);
    };
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load();
    }, SUITE_BAR_REFRESH_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [enabled, locale, setLocale, localeSaved]);

  /** Removes the banner on this page at once and tells the dashboard; a failure changes nothing here. */
  const dismiss = useCallback((id: number) => {
    setDismissed((d) => [...d, id]);
    void api.post(`/api/suite-bar/messages/${id}/dismiss`).catch(() => undefined);
  }, []);

  const shown = enabled ? bar : null;
  return {
    bar: shown,
    messages: shown ? shown.messages.filter((m) => !dismissed.includes(m.id)) : [],
    announcement: enabled ? announcement : '',
    dismiss,
  };
}

/** The bell: a link to the dashboard's notification panel, with the unread count as a badge. */
export function SuiteBell({ bar, className = '' }: { bar: SuiteBarState; className?: string }) {
  const { t } = useI18n();
  const label = t('suiteBar.notifications');
  // A screen reader hears "Notifications, 3 unread": the badge's words come from the dashboard's unreadText.
  return (
    <a className={`suite-bell ${className}`} href={bar.panelUrl} title={label} aria-label={bar.unread > 0 ? `${label}, ${bar.unreadText}` : label}>
      <Bell size={18} aria-hidden="true" />
      {bar.unread > 0 && (
        <span className="suite-bell__badge" aria-hidden="true">
          {bar.unread > 99 ? '99+' : bar.unread}
        </span>
      )}
    </a>
  );
}

/** A visually hidden polite live region that tells when the count grew. */
export function SuiteBarAnnouncer({ text }: { text: string }) {
  return (
    <div className="visually-hidden suite-bar__live" aria-live="polite">
      {text}
    </div>
  );
}

/** The administrators' messages, each as a banner with the severity in words, "Read more" and "Dismiss". */
export function SuiteBanners({ messages, onDismiss }: { messages: SuiteBarMessage[]; onDismiss: (id: number) => void }) {
  const { t } = useI18n();
  if (messages.length === 0) return null;
  const dismiss = (id: number) => {
    onDismiss(id);
    // The banner goes away; focus moves to the page's main content.
    document.getElementById('main')?.focus();
  };
  return (
    <div className="suite-banners">
      {messages.map((m) => (
        <div key={m.id} className={`notice notice--${m.severity} suite-banner`}>
          <p className="suite-banner__text">
            <strong>{t(m.severity === 'warning' ? 'suiteBar.warning' : 'suiteBar.info')}:</strong> {m.text}
            {m.link && (
              <>
                {' '}
                <a href={m.link} target="_blank" rel="noopener noreferrer">
                  {t('suiteBar.readMore')} <ExternalLink size={12} aria-hidden="true" />
                  <span className="visually-hidden"> {t('suiteBar.newTab')}</span>
                </a>
              </>
            )}
          </p>
          <button type="button" className="button button--small suite-banner__dismiss" onClick={() => dismiss(m.id)}>
            <X size={14} aria-hidden="true" /> {t('suiteBar.dismiss')}
          </button>
        </div>
      ))}
    </div>
  );
}
