// A fake OpenID Connect provider for tests: discovery, a key set, a token endpoint and signed tokens, on a local
// HTTP server. No network access is needed.
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWTPayload } from 'jose';

export type Claims = JWTPayload & Record<string, unknown>;

export interface FakeProvider {
  issuer: string;
  /** Signs a token with the published key. iss, iat and exp are filled in unless given. */
  sign(claims: Claims): Promise<string>;
  /** Signs a token with a key the provider does not publish. */
  signWithUnknownKey(claims: Claims): Promise<string>;
  /** Makes the token endpoint answer this code once with the ID token, if the PKCE verifier matches the challenge. */
  expectCode(code: string, idToken: string, codeChallenge: string): void;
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
  const codes = new Map<string, { idToken: string; challenge: string }>();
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
    if (req.method === 'GET' && path === '/jwks') return json(200, { keys: [jwk] });
    if (req.method === 'POST' && path === '/token') {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        const form = new URLSearchParams(body);
        tokenRequests.push(form);
        const code = form.get('code') ?? '';
        const expected = codes.get(code);
        codes.delete(code);
        const verifier = form.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (!expected || challenge !== expected.challenge || form.get('client_secret') !== clientSecret) {
          return json(400, { error: 'invalid_grant' });
        }
        return json(200, { access_token: 'opaque', token_type: 'Bearer', expires_in: 300, id_token: expected.idToken });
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
    expectCode: (code, idToken, codeChallenge) => codes.set(code, { idToken, challenge: codeChallenge }),
    tokenRequests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
