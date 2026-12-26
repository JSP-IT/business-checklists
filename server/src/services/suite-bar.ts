// The suite bar of JSP-IT Business Suite: the person's number of unread notifications and the administrators' messages,
// from the dashboard's GET /api/suite-bar, asked by this server with the person's own access token (integration
// contract version 1, "Suite bar"). The web client asks this app's own routes; the token never reaches the browser.
import { safeLang } from '../auth/oidc.ts';
import type { Lang } from '../export/labels.ts';
import { isHttpUrl, type SuiteCalls } from './suite-calls.ts';

/** Time limit of one call to the dashboard for the bar. */
export const BAR_TIMEOUT_MS = 3_000;
/** How long an answer is kept per session and language, so that a busy page does not hammer the dashboard. */
export const BAR_CACHE_MS = 60_000;
/** At most this many messages are shown. */
export const MAX_MESSAGES = 10;
/** Kept answers are pruned when there are more than this many. */
const MAX_CACHED = 5_000;

export interface BarMessage {
  id: number;
  severity: 'info' | 'warning';
  text: string;
  link: string | null;
}

/** What the web client gets: checked and cleaned from the dashboard's answer. */
export interface Bar {
  unread: number;
  unreadText: string;
  complete: boolean;
  panelUrl: string;
  messages: BarMessage[];
  /** The language the person has chosen in the suite; left out when there is none. */
  language?: Lang;
}

interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Trimmed plain text of 1..max characters on one line, else ''. Line breaks and tabs become spaces. */
function plainText(v: unknown, max: number): string {
  if (typeof v !== 'string' || v.length > max * 2) return '';
  const s = v.replace(/[\t\r\n]+/g, ' ').trim();
  if (!s || s.length > max || /[\u0000-\u001F\u007F]/.test(s)) return '';
  return s;
}

/** The app's own words for the count, when the dashboard's are missing or unusable. */
export function unreadWords(unread: number, lang: Lang): string {
  return lang === 'fi' ? `${unread} lukematonta` : `${unread} unread`;
}

/**
 * Checks the dashboard's answer; null when it is not a usable bar (wrong contract or count). Messages and fields that
 * are not valid are dropped; `panelUrl` is used only under the dashboard's public address `suiteUrl`.
 */
export function parseBar(body: unknown, suiteUrl: string, lang: Lang): Bar | null {
  if (!isRecord(body) || body.contract !== 1) return null;
  const unread = body.unread;
  if (typeof unread !== 'number' || !Number.isSafeInteger(unread) || unread < 0) return null;
  const panel = body.panelUrl;
  const panelUrl =
    isHttpUrl(panel, 2000) && (panel === suiteUrl || panel.startsWith(`${suiteUrl}/`) || panel.startsWith(`${suiteUrl}?`) || panel.startsWith(`${suiteUrl}#`))
      ? panel
      : `${suiteUrl}/notifications`;
  const language = safeLang(body.language);
  const messages: BarMessage[] = [];
  const seen = new Set<number>();
  for (const m of Array.isArray(body.messages) ? body.messages.slice(0, 50) : []) {
    if (messages.length >= MAX_MESSAGES) break;
    if (!isRecord(m)) continue;
    const id = m.id;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    const text = plainText(m.text, 500);
    if (!text) continue;
    seen.add(id);
    messages.push({ id, severity: m.severity === 'warning' ? 'warning' : 'info', text, link: isHttpUrl(m.link, 2000) ? m.link : null });
  }
  return {
    unread,
    unreadText: plainText(body.unreadText, 40) || unreadWords(unread, lang),
    complete: body.complete !== false,
    panelUrl,
    messages,
    ...(language ? { language } : {}),
  };
}

/** Asks the dashboard for the bar and forwards dismissals, with a short cache per session and language. */
export class SuiteBar {
  private readonly calls: SuiteCalls;
  /** The dashboard's address for calls from this server (SUITE_INTERNAL_URL, else SUITE_URL). */
  private readonly url: string;
  /** The dashboard's public address (SUITE_URL), which the bell links to. */
  private readonly suiteUrl: string;
  private readonly now: () => Date;
  private readonly cache = new Map<string, { at: number; bar: Bar | null }>();
  /** Calls in progress per session and language, so that parallel requests share one call. */
  private readonly pending = new Map<string, Promise<Bar | null>>();
  /** Languages on their way to the dashboard, per session. */
  private readonly telling = new Map<string, Promise<void>>();
  /** Languages that the dashboard did not take, per session: its own, older one must not turn the app back. */
  private readonly untold = new Map<string, Lang>();

  constructor(deps: { calls: SuiteCalls; url: string; suiteUrl: string; now: () => Date }) {
    this.calls = deps.calls;
    this.url = deps.url;
    this.suiteUrl = deps.suiteUrl;
    this.now = deps.now;
  }

  /**
   * The bar for the session `sessionToken`, or null when there is none: no access token (a password session, one from
   * before the app kept tokens, or a failed refresh), or the dashboard refused, did not answer in 3 seconds or answered
   * something that is not a bar. An answer, also a failed one, is kept for a minute.
   */
  async get(sessionToken: string, lang: Lang, log?: Logger): Promise<Bar | null> {
    // The dashboard hears of a new language first, so that its answer has it.
    await this.telling.get(sessionToken);
    const key = `${lang}:${sessionToken}`;
    const at = this.now().getTime();
    const kept = this.cache.get(key);
    if (kept && at - kept.at >= 0 && at - kept.at < BAR_CACHE_MS) return kept.bar;
    const running = this.pending.get(key);
    if (running) return running;
    const call: Promise<Bar | null> = this.fetchBar(sessionToken, lang, log)
      .then((bar) => {
        // Not kept when the session's answers were forgotten during the call.
        if (bar !== undefined && this.pending.get(key) === call) this.remember(key, bar);
        return bar ?? null;
      })
      .finally(() => {
        if (this.pending.get(key) === call) this.pending.delete(key);
      });
    this.pending.set(key, call);
    return call;
  }

  /** undefined: no token, nothing to keep (asking again costs nothing). */
  private async fetchBar(sessionToken: string, lang: Lang, log?: Logger): Promise<Bar | null | undefined> {
    const accessToken = await this.calls.accessToken(sessionToken, log);
    if (!accessToken) return undefined;
    const res = await this.calls.call(`${this.url}/api/suite-bar`, { method: 'GET', accessToken, lang, timeoutMs: BAR_TIMEOUT_MS }, log);
    if (res.state !== 'ok') return null;
    const bar = parseBar(res.body, this.suiteUrl, lang);
    if (!bar) log?.warn({ url: this.url }, 'JSP-IT Business Suite dashboard sent a suite bar of the wrong shape');
    const untold = this.untold.get(sessionToken);
    if (bar && untold) {
      if (bar.language === untold) this.untold.delete(sessionToken);
      else delete bar.language;
    }
    return bar;
  }

  private remember(key: string, bar: Bar | null): void {
    const at = this.now().getTime();
    if (this.cache.size >= MAX_CACHED) {
      for (const [k, v] of this.cache) if (at - v.at >= BAR_CACHE_MS || at < v.at) this.cache.delete(k);
      if (this.cache.size >= MAX_CACHED) this.cache.clear();
    }
    this.cache.set(key, { at, bar });
  }

  /** Forgets the kept answers of the session, also those on their way (after a dismissal or a new language, and at sign-out). */
  forget(sessionToken: string): void {
    for (const lang of ['en', 'fi'] as const) {
      this.cache.delete(`${lang}:${sessionToken}`);
      this.pending.delete(`${lang}:${sessionToken}`);
    }
  }

  /**
   * Tells the dashboard the language that the person chose with the app's own switch, for every app of the suite. Never
   * fails: whatever the dashboard answers, the app keeps the language.
   */
  async tellLanguage(sessionToken: string, language: Lang, log?: Logger): Promise<void> {
    this.forget(sessionToken);
    // One at a time, so that the dashboard gets the last choice last.
    const before = this.telling.get(sessionToken) ?? Promise.resolve();
    const told = before.then(() => this.sendLanguage(sessionToken, language, log)).catch(() => undefined);
    this.telling.set(sessionToken, told);
    await told;
    if (this.telling.get(sessionToken) === told) this.telling.delete(sessionToken);
  }

  private async sendLanguage(sessionToken: string, language: Lang, log?: Logger): Promise<void> {
    if (this.untold.size >= MAX_CACHED) this.untold.clear();
    this.untold.set(sessionToken, language);
    const accessToken = await this.calls.accessToken(sessionToken, log);
    if (!accessToken) return;
    const res = await this.calls.call(
      `${this.url}/api/suite-bar/language`,
      { method: 'PUT', accessToken, lang: language, timeoutMs: BAR_TIMEOUT_MS, body: { language } },
      log,
    );
    if (res.state === 'ok') this.untold.delete(sessionToken);
  }

  /**
   * Dismisses the message `id` for the person at the dashboard (and so in every app). Never fails: whatever the
   * dashboard answers, the banner goes away on this page.
   */
  async dismiss(sessionToken: string, id: number, lang: Lang, log?: Logger): Promise<void> {
    this.forget(sessionToken);
    const accessToken = await this.calls.accessToken(sessionToken, log);
    if (!accessToken) return;
    await this.calls.call(`${this.url}/api/suite-bar/messages/${id}/dismiss`, { method: 'POST', accessToken, lang, timeoutMs: BAR_TIMEOUT_MS }, log);
    // The answer of a call that was under way before the dismissal must not bring the message back.
    this.forget(sessionToken);
  }
}
