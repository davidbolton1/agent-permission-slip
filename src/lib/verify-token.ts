import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';

export type StoreClaims = JWTPayload & { scope?: string; authorization_details?: unknown };

let remoteKeys: JWTVerifyGetKey | undefined;
function auth0Keys() {
  remoteKeys ??= createRemoteJWKSet(new URL(`https://${process.env.AUTH0_DOMAIN}/.well-known/jwks.json`));
  return remoteKeys;
}

// Tests pass their own keys. The app uses the tenant's JWKS.
export async function verifyStoreToken(
  req: Request,
  requiredScope: string,
  keys: JWTVerifyGetKey = auth0Keys(),
): Promise<StoreClaims> {
  const header = req.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const { payload } = await jwtVerify<StoreClaims>(token, keys, {
    issuer: `https://${process.env.AUTH0_DOMAIN}/`,
    audience: process.env.STORE_API_AUDIENCE,
  });
  const scopes = (payload.scope ?? '').split(' ');
  if (!scopes.includes(requiredScope)) throw new Error(`Token is missing ${requiredScope}`);
  return payload;
}
