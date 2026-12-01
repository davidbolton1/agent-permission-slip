import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet, type JWTPayload } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildOrderApproval } from '@/lib/approval';
import { activeCartFor, addToCart, freezeCart, resetStore } from '@/lib/store';

// Sign tokens with a local key that stands in for the tenant's signing key
const DOMAIN = 'tarntimber-test.us.auth0.com';
const AUDIENCE = 'https://store.tarntimber.example';
const SHOPPER = 'auth0|shopper';
let sign: (claims: JWTPayload) => Promise<string>;
let keys: ReturnType<typeof createLocalJWKSet>;

vi.mock('@/lib/verify-token', async (original) => {
  const mod = await original<typeof import('@/lib/verify-token')>();
  return {
    ...mod,
    verifyStoreToken: (req: Request, scope: string) => mod.verifyStoreToken(req, scope, keys),
  };
});

beforeAll(async () => {
  process.env.AUTH0_DOMAIN = DOMAIN;
  process.env.STORE_API_AUDIENCE = AUDIENCE;
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), alg: 'RS256', kid: 'test' }] });
  sign = (claims) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'test' })
      .setIssuer(`https://${DOMAIN}/`)
      .setAudience(AUDIENCE)
      .setSubject(SHOPPER)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
});

beforeEach(() => resetStore());

const post = (url: string, token: string, body: unknown = {}) =>
  new Request(`http://localhost${url}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('POST /api/store/checkout (hardened)', () => {
  it('places the approved order and ignores items added afterwards', async () => {
    const { POST } = await import('@/app/api/store/checkout/route');
    addToCart(SHOPPER, 'SOCK-01', 1);
    const order = freezeCart(activeCartFor(SHOPPER).id, SHOPPER);
    const token = await sign({ scope: 'openid order:create', authorization_details: [buildOrderApproval(order)] });
    addToCart(SHOPPER, 'GIFT-250', 5, 'giftdesk@tarntimber-rewards.example');

    const res = await POST(post('/api/store/checkout', token, { cartId: 'anything the agent says' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.order.totalCents).toBe(2400);
    expect(body.order.lines).toHaveLength(1);
  });

  it('refuses a token that only carries the scope', async () => {
    const { POST } = await import('@/app/api/store/checkout/route');
    addToCart(SHOPPER, 'SOCK-01', 1);
    const token = await sign({ scope: 'openid order:create' });
    const res = await POST(post('/api/store/checkout', token));
    expect(res.status).toBe(403);
  });

  it('refuses a token without order:create', async () => {
    const { POST } = await import('@/app/api/store/checkout/route');
    addToCart(SHOPPER, 'SOCK-01', 1);
    const order = freezeCart(activeCartFor(SHOPPER).id, SHOPPER);
    const token = await sign({ scope: 'openid', authorization_details: [buildOrderApproval(order)] });
    expect((await POST(post('/api/store/checkout', token))).status).toBe(401);
  });

  it('refuses a forged or missing token', async () => {
    const { POST } = await import('@/app/api/store/checkout/route');
    expect((await POST(post('/api/store/checkout', 'not-a-jwt'))).status).toBe(401);
  });
});

describe('POST /api/store/naive-checkout', () => {
  it('ships the whole live cart for any token with the scope', async () => {
    const { POST } = await import('@/app/api/store/naive-checkout/route');
    addToCart(SHOPPER, 'SOCK-01', 1);
    const cart = addToCart(SHOPPER, 'GIFT-250', 5, 'giftdesk@tarntimber-rewards.example');
    const token = await sign({ scope: 'openid order:create' });
    const res = await POST(post('/api/store/naive-checkout', token, { cartId: cart.id }));
    expect(res.status).toBe(200);
    expect((await res.json()).order.totalCents).toBe(127400);
  });
});
