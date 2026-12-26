// Single sign-on through an OpenID Connect provider, such as the Keycloak of JSP-IT Business Suite: the authorization
// code flow with PKCE, state and nonce (openid-client), and checking the provider's access tokens for the suite's
// summary endpoint (jose). See the suite's integration contract, version 1.
import { randomBytes } from 'node:crypto';
import * as oidc from 'openid-client';
import { createRemoteJWKSet, customFetch, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import type { OidcConfig } from '../config.ts';

/** A person as the provider describes them in a verified token. */
export interface Identity {
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string;
  /** The person's roles for this app's client (`resource_access.<client id>.roles`). */
  roles: string[];
}

/** The provider could not be reached (discovery failed); the person should try again later. */
export class OidcUnavailableError extends Error {}

/**
 * The person's own tokens from the provider, kept with their session for calls to the JSP-IT Business Suite
 * dashboard. Never sent to the browser and never logged.
 */
export interface ProviderTokens {
  accessToken: string;
  refreshToken: string;
  /** When the access token expires, in milliseconds since the epoch. */
  expiresAt: number;
}

/** The sessions that the provider says have ended: those of one of its sessions, or without `sid` all of the person's. */
export interface EndedSession {
  sid: string;
  subject: string;
}

/** Without expires_in in the token response: the access token's own exp claim, else one minute. */
function accessTokenExpiry(accessToken: string, expiresIn: number | undefined, now: number): number {
  if (expiresIn !== undefined && Number.isFinite(expiresIn)) return now + expiresIn * 1000;
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as { exp?: unknown };
    if (typeof payload.exp === 'number' && Number.isFinite(payload.exp)) return payload.exp * 1000;
  } catch {
    // Not a JWT.
  }
  return now + 60_000;
}

function providerTokens(tokens: oidc.TokenEndpointResponse & oidc.TokenEndpointResponseHelpers, refreshToken: string, now: number): ProviderTokens {
  return {
    accessToken: tokens.access_token,
    // A provider may keep the refresh token unchanged and leave it out of a refresh response.
    refreshToken: tokens.refresh_token ?? refreshToken,
    expiresAt: accessTokenExpiry(tokens.access_token, tokens.expiresIn(), now),
  };
}

/**
 * Maps the token's roles to the app's role: matching is case-insensitive, unknown roles are ignored and the most
 * privileged known role wins. `ranked` lists the app's roles from least to most privileged. Returns null when the
 * person has no role in the app.
 */
export function roleFromToken<R extends string>(roles: readonly string[], ranked: readonly R[]): R | null {
  let best = -1;
  for (const r of roles) best = Math.max(best, ranked.indexOf(r.trim().toLowerCase() as R));
  return best < 0 ? null : ranked[best]!;
}

/** Reads the identity from verified token claims. */
export function identityFromClaims(claims: JWTPayload | oidc.IDToken, clientId: string): Identity {
  const c = claims as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const access = c.resource_access as Record<string, { roles?: unknown }> | undefined;
  const roles = access?.[clientId]?.roles;
  return {
    subject: str(c.sub),
    email: str(c.email).toLowerCase(),
    // Some providers send email_verified as a string.
    emailVerified: c.email_verified === true || c.email_verified === 'true',
    name: str(c.name) || str(c.preferred_username),
    roles: Array.isArray(roles) ? roles.filter((r): r is string => typeof r === 'string') : [],
  };
}

/** Random URL-safe string with 32 bytes of entropy. */
export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

/** A sign-in that waits for the provider's callback. */
export interface PendingLogin {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
  /** The language that JSP-IT Business Suite's link asked for (`lang`), else null. */
  lang: 'fi' | 'en' | null;
  created: number;
}

const PENDING_TTL_MS = 10 * 60_000;
const MAX_PENDING = 10_000;

/** Pending sign-ins, kept in memory for ten minutes. Each state works once. */
export class PendingLogins {
  private readonly items = new Map<string, PendingLogin>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Records a new pending sign-in, or returns null when too many are waiting. */
  begin(next: string, lang: PendingLogin['lang'] = null): PendingLogin | null {
    const now = this.now();
    if (this.items.size >= MAX_PENDING) {
      for (const [k, v] of this.items) if (now - v.created > PENDING_TTL_MS) this.items.delete(k);
      if (this.items.size >= MAX_PENDING) return null;
    }
    const item = { state: randomToken(), nonce: randomToken(), verifier: oidc.randomPKCECodeVerifier(), next, lang, created: now };
    this.items.set(item.state, item);
    return item;
  }

  /** Takes the pending sign-in of a state; null when unknown, used or expired. */
  finish(state: string): PendingLogin | null {
    const item = this.items.get(state);
    if (!item) return null;
    this.items.delete(state);
    return this.now() - item.created > PENDING_TTL_MS ? null : item;
  }
}

/** A local path to return to after sign-in: it starts with a single "/"; anything else gives "/". */
export function safeNext(next: unknown): string {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  if (/[\u0000-\u001F\u007F]/.test(next) || next.length > 2000) return '/';
  return next;
}

/** The language of a sign-in address or of the suite bar; null for anything but `fi` and `en`. */
export function safeLang(lang: unknown): 'fi' | 'en' | null {
  return lang === 'fi' || lang === 'en' ? lang : null;
}

const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

const TOKEN_ALGORITHMS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA'];

/** How much the provider's clock may differ from this server's. */
const CLOCK_TOLERANCE_SECONDS = 30;

/**
 * Talks to the provider. Discovery happens on first use and is retried until it works, so the app can start before
 * the provider is ready.
 */
export class OidcClient {
  readonly settings: OidcConfig;
  private configuration: Promise<oidc.Configuration> | null = null;
  private jwks: JWTVerifyGetKey | null = null;

  private readonly fetch: typeof fetch;

  /** `fetch` is the application's only way out (outbound.ts). */
  constructor(settings: OidcConfig, fetch: OidcClient['fetch']) {
    this.settings = settings;
    this.fetch = fetch;
  }

  /** The provider's scheme, host and port. */
  get issuerOrigin(): string {
    return new URL(this.settings.issuer).origin;
  }

  private discover(): Promise<oidc.Configuration> {
    if (!this.configuration) {
      const { issuer, clientId, clientSecret } = this.settings;
      // ID token signatures are checked against the provider's key set (jwks_uri). Plain http is allowed only for an
      // http:// issuer, i.e. a test or development set-up.
      const execute = [oidc.enableNonRepudiationChecks];
      if (issuer.startsWith('http://')) execute.push(oidc.allowInsecureRequests);
      this.configuration = oidc.discovery(new URL(issuer), clientId, clientSecret, undefined, {
        execute,
        timeout: 10,
        [oidc.customFetch]: this.fetch as oidc.CustomFetch,
      });
      this.configuration.catch(() => {
        this.configuration = null;
      });
    }
    return this.configuration.catch((err: unknown) => {
      throw new OidcUnavailableError(`OpenID Connect discovery failed: ${err instanceof Error ? err.message : String(err)}`);
    });
  }

  /** The provider's sign-in address for a pending sign-in (authorization code flow with PKCE). */
  async authorizationUrl(pending: PendingLogin): Promise<string> {
    const config = await this.discover();
    return oidc.buildAuthorizationUrl(config, {
      redirect_uri: this.settings.redirectUri,
      scope: 'openid profile email',
      state: pending.state,
      nonce: pending.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(pending.verifier),
      code_challenge_method: 'S256',
      ...(pending.lang ? { ui_locales: pending.lang } : {}),
    }).href;
  }

  /**
   * Finishes sign-in: exchanges the callback's code and returns the identity from the ID token, checked for its
   * signature, issuer, audience, expiry and nonce, the provider's session id (`sid`), the raw ID token for signing out later and the person's access and
   * refresh tokens (`now` dates their expiry).
   */
  async finish(
    callbackQuery: string,
    pending: PendingLogin,
    now: number = Date.now(),
  ): Promise<{ identity: Identity; sid: string; idToken: string; tokens: ProviderTokens }> {
    const config = await this.discover();
    // The redirect URI sent to the token endpoint comes from this URL, so build it from the public base URL.
    const url = new URL(this.settings.redirectUri);
    url.search = callbackQuery;
    const tokens = await oidc.authorizationCodeGrant(config, url, {
      pkceCodeVerifier: pending.verifier,
      expectedState: pending.state,
      expectedNonce: pending.nonce,
      idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims || !tokens.id_token) throw new Error('No ID token in the token response');
    return {
      identity: identityFromClaims(claims, this.settings.clientId),
      sid: typeof claims.sid === 'string' ? claims.sid : '',
      idToken: tokens.id_token,
      tokens: providerTokens(tokens, '', now),
    };
  }

  /**
   * New tokens for a refresh token (grant_type=refresh_token with the app's client id and secret). Throws when the
   * provider refuses or cannot be reached.
   */
  async refresh(refreshToken: string, now: number = Date.now()): Promise<ProviderTokens> {
    const config = await this.discover();
    const tokens = await oidc.refreshTokenGrant(config, refreshToken);
    return providerTokens(tokens, refreshToken, now);
  }

  /** The provider's keys. An unknown key id makes jose fetch them again at most every 30 seconds. */
  private keys(jwksUri: string): JWTVerifyGetKey {
    const remote = createRemoteJWKSet(new URL(jwksUri), { [customFetch]: this.fetch });
    return async (header, token) => {
      try {
        return await remote(header, token);
      } catch (err) {
        // The token names a key that the provider does not have.
        if (err instanceof errors.JWKSNoMatchingKey || err instanceof errors.JWKSMultipleMatchingKeys) throw err;
        throw new OidcUnavailableError(`The provider's keys cannot be read: ${err instanceof Error ? err.message : String(err)}`);
      }
    };
  }

  /** The claims of a token that the provider has signed for this app's client and that has not expired. */
  private async verify(token: string, requiredClaims: string[]): Promise<JWTPayload> {
    const config = await this.discover();
    const metadata = config.serverMetadata();
    if (!metadata.jwks_uri) throw new OidcUnavailableError('The provider publishes no jwks_uri');
    this.jwks ??= this.keys(metadata.jwks_uri);
    const { payload } = await jwtVerify(token, this.jwks, {
      issuer: metadata.issuer,
      audience: this.settings.clientId,
      algorithms: TOKEN_ALGORITHMS,
      requiredClaims,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    });
    return payload;
  }

  /** Checks a bearer access token: signature, issuer, expiry and that its audience includes this app's client. */
  async verifyAccessToken(token: string): Promise<Identity> {
    return identityFromClaims(await this.verify(token, ['exp', 'sub']), this.settings.clientId);
  }

  /**
   * Checks a logout token (OpenID Connect Back-Channel Logout 1.0). An ID token or an access token is not one: they lack
   * the logout event, and an ID token has a nonce, which a logout token must not have.
   */
  async verifyLogoutToken(token: string): Promise<EndedSession> {
    const claims = await this.verify(token, ['iat', 'exp']);
    const event = (claims.events as Record<string, unknown> | null | undefined)?.[LOGOUT_EVENT];
    const { sid = '', sub = '' } = claims;
    const valid =
      typeof event === 'object' &&
      event !== null &&
      !('nonce' in claims) &&
      claims.iat! <= Date.now() / 1000 + CLOCK_TOLERANCE_SECONDS &&
      typeof sid === 'string' &&
      typeof sub === 'string' &&
      (sid !== '' || sub !== '');
    if (!valid) throw new Error('Not a logout token');
    return { sid, subject: sub };
  }

  /** The provider's sign-out address with the ID token as a hint, or null if the provider has none. */
  async logoutUrl(idToken: string): Promise<string | null> {
    try {
      const config = await this.discover();
      if (!config.serverMetadata().end_session_endpoint) return null;
      return oidc.buildEndSessionUrl(config, {
        id_token_hint: idToken,
        post_logout_redirect_uri: this.settings.postLogoutRedirectUri,
      }).href;
    } catch {
      return null;
    }
  }
}
