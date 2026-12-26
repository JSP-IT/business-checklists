import type { Lang } from '../export/labels.ts';
import { APP_NAMES } from '../services/suite-summary.ts';
import type { LinkRefusal } from './link.ts';

/** Picks Finnish or English from an Accept-Language header, by preference order; English when neither is there. */
export function pickLang(header: string | undefined, fallback: Lang = 'en'): Lang {
  if (!header) return fallback;
  const ranked = header
    .split(',')
    .map((part, i) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      return { lang: tag.trim().toLowerCase().split('-')[0] ?? '', q: q ? Number(q.slice(2)) || 0 : 1, i };
    })
    .filter((x) => x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  for (const { lang } of ranked) if (lang === 'fi' || lang === 'en') return lang;
  return fallback;
}

export type SsoError = LinkRefusal | 'failed' | 'unavailable';

const messages: Record<Lang, Record<SsoError | 'title' | 'back', string>> = {
  en: {
    title: 'Sign-in did not succeed',
    back: 'Back to sign-in',
    failed: 'Single sign-on did not succeed. Please try again.',
    unavailable: 'The sign-in service is not reachable right now. Please try again in a moment.',
    no_access: 'You do not have access to this app. Ask your administrator.',
    no_email: 'Your account has no email address. Ask your administrator to add one.',
    email_conflict: 'A user with your email address already exists here and could not be linked to your account. Ask your administrator.',
    inactive: 'Your user account in this app is inactive. Ask your administrator.',
  },
  fi: {
    title: 'Kirjautuminen ei onnistunut',
    back: 'Takaisin kirjautumiseen',
    failed: 'Kertakirjautuminen ei onnistunut. Yritä uudelleen.',
    unavailable: 'Kirjautumispalveluun ei juuri nyt saada yhteyttä. Yritä hetken päästä uudelleen.',
    no_access: 'Sinulla ei ole pääsyä tähän sovellukseen. Kysy ylläpitäjältä.',
    no_email: 'Tililläsi ei ole sähköpostiosoitetta. Pyydä ylläpitäjää lisäämään se.',
    email_conflict: 'Täällä on jo käyttäjä sähköpostiosoitteellasi, eikä sitä voitu yhdistää tiliisi. Kysy ylläpitäjältä.',
    inactive: 'Käyttäjätilisi tässä sovelluksessa on poistettu käytöstä. Kysy ylläpitäjältä.',
  },
};

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A small stand-alone page that explains why single sign-on failed. */
export function ssoErrorPage(error: SsoError, lang: Lang): string {
  const m = messages[lang];
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(m.title)} – ${escapeHtml(APP_NAMES[lang])}</title>
<link rel="stylesheet" href="/auth/oidc/error.css">
</head>
<body>
<main>
<h1>${escapeHtml(m.title)}</h1>
<p>${escapeHtml(m[error])}</p>
<p><a href="/">${escapeHtml(m.back)}</a></p>
</main>
</body>
</html>
`;
}

/** Styles of the error page (served from the app, as the Content-Security-Policy allows no inline styles). */
export const SSO_ERROR_CSS = `body{margin:0;font:16px/1.5 system-ui,sans-serif;background:Canvas;color:CanvasText}
main{max-width:32rem;margin:15vh auto 0;padding:0 1.5rem}
h1{font-size:1.5rem;margin:0 0 1rem}
a{color:LinkText}
`;
