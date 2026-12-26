// A fake OpenID Connect provider for tests: discovery, a key set, a token endpoint and signed tokens, on a local
// HTTP server. No network access is needed.
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWTPayload } from 'jose';

export type Claims = JWTPayload & Record<string, unknown>;

/** Tokens the fake token endpoint hands out. */
export interface IssuedTokens {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
}

const tokenAnswer = (t: IssuedTokens) => ({
  access_token: t.accessToken,
  token_type: 'Bearer',
  ...(t.expiresIn !== undefined ? { expires_in: t.expiresIn } : {}),
  ...(t.refreshToken ? { refresh_token: t.refreshToken } : {}),
});

export interface FakeProvider {
  issuer: string;
  /** Signs a token with the published key. iss, iat and exp are filled in unless given. */
  sign(claims: Claims): Promise<string>;
  /** Signs a token with a key the provider does not publish. */
  signWithUnknownKey(claims: Claims): Promise<string>;
  /**
   * Makes the token endpoint answer this code once with the ID token, if the PKCE verifier matches the challenge.
   * `tokens` gives the access token, refresh token and expires_in of the answer (default: an opaque access token only).
   */
  expectCode(code: string, idToken: string, codeChallenge: string, tokens?: IssuedTokens): void;
  /** Makes the token endpoint accept this refresh token once (grant_type=refresh_token) and answer with `tokens`. */
  expectRefresh(refreshToken: string, tokens: IssuedTokens): void;
  /** Delay of refresh answers in milliseconds. */
  refreshDelayMs: number;
  /** How many times the key set was asked for. */
  readonly keyRequests: number;
  /** Whether the key set answers with an error. */
  keysDown: boolean;
  /** Requests that reached the token endpoint. */
  tokenRequests: URLSearchParams[];
  close(): Promise<void>;
}

/** Typical claims of a person with roles for a client. */
export function person(sub: string, email: string, clientId: string, ...roles: string[]): Claims {
  return {
    sub,
    email,
    email_verified: true,
    name: `Test ${sub}`,
    aud: clientId,
    azp: clientId,
    resource_access: { [clientId]: { roles } },
  };
}

export async function startProvider(clientSecret = 'test-secret'): Promise<FakeProvider> {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const other = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, { idToken: string; challenge: string; tokens: IssuedTokens }>();
  const refreshes = new Map<string, IssuedTokens>();
  const state = { refreshDelayMs: 0, keyRequests: 0, keysDown: false };
  const tokenRequests: URLSearchParams[] = [];
  let issuer = '';

  const server: Server = createServer((req, res) => {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && path === '/.well-known/openid-configuration') {
      return json(200, {
        issuer,
        authorization_endpoint: `${issuer}/auth`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        end_session_endpoint: `${issuer}/logout`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      });
    }
    if (req.method === 'GET' && path === '/jwks') {
      state.keyRequests++;
      return state.keysDown ? json(500, { error: 'down' }) : json(200, { keys: [jwk] });
    }
    if (req.method === 'POST' && path === '/token') {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        const form = new URLSearchParams(body);
        tokenRequests.push(form);
        if (form.get('grant_type') === 'refresh_token') {
          const refresh = form.get('refresh_token') ?? '';
          const next = refreshes.get(refresh);
          refreshes.delete(refresh);
          const answer = () =>
            !next || form.get('client_secret') !== clientSecret ? json(400, { error: 'invalid_grant' }) : json(200, tokenAnswer(next));
          if (state.refreshDelayMs) setTimeout(answer, state.refreshDelayMs);
          else answer();
          return;
        }
        const code = form.get('code') ?? '';
        const expected = codes.get(code);
        codes.delete(code);
        const verifier = form.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (!expected || challenge !== expected.challenge || form.get('client_secret') !== clientSecret) {
          return json(400, { error: 'invalid_grant' });
        }
        return json(200, { ...tokenAnswer(expected.tokens), id_token: expected.idToken });
      });
      return;
    }
    json(404, { error: 'not_found' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const signWith = (key: CryptoKey, kid: string) => async (claims: Claims) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ iss: issuer, iat: now, exp: now + 300, ...claims })
      .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
      .sign(key);
  };

  return {
    issuer,
    sign: signWith(privateKey, 'test-key'),
    signWithUnknownKey: signWith(other.privateKey, 'other-key'),
    expectCode: (code, idToken, codeChallenge, tokens = { accessToken: 'opaque', expiresIn: 300 }) =>
      codes.set(code, { idToken, challenge: codeChallenge, tokens }),
    expectRefresh: (refreshToken, tokens) => refreshes.set(refreshToken, tokens),
    get refreshDelayMs() {
      return state.refreshDelayMs;
    },
    set refreshDelayMs(ms: number) {
      state.refreshDelayMs = ms;
    },
    get keyRequests() {
      return state.keyRequests;
    },
    get keysDown() {
      return state.keysDown;
    },
    set keysDown(down: boolean) {
      state.keysDown = down;
    },
    tokenRequests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
