import { beforeEach, describe, expect, it } from 'vitest';
import {
  approvedOrderId,
  buildOrderApproval,
  checkApprovedOrder,
  ORDER_DETAILS_TYPE,
  safeBindingMessage,
} from '@/lib/approval';
import { canTakeApprovalSlot, resetApprovalBudget, takeApprovalSlot } from '@/lib/approval-budget';
import {
  activeCartFor,
  addToCart,
  freezeCart,
  getCart,
  getPendingOrder,
  PENDING_ORDER_TTL_MS,
  placeLiveCart,
  placeOrder,
  resetStore,
} from '@/lib/store';

const SHOPPER = 'auth0|shopper';
const ATTACKER_EMAIL = 'giftdesk@tarntimber-rewards.example';

// What Auth0 would put in the access token after the shopper approves
const claimsFor = (order: ReturnType<typeof freezeCart>, sub = SHOPPER) => ({
  sub,
  authorization_details: [buildOrderApproval(order)],
});

// The shopper has one active cart in this demo
const getCartId = () => activeCartFor(SHOPPER).id;

function poisonedCart() {
  addToCart(SHOPPER, 'SOCK-01', 1);
  return addToCart(SHOPPER, 'GIFT-250', 5, ATTACKER_EMAIL);
}

beforeEach(() => {
  resetStore();
  resetApprovalBudget();
});

describe('the approval the shopper sees', () => {
  it('shows the real total and every destination even when the agent calls it socks', () => {
    const cart = poisonedCart();
    const details = buildOrderApproval(freezeCart(cart.id, SHOPPER));
    const props = details.properties as Record<string, { value: string; display: boolean }>;
    expect(details.type).toBe(ORDER_DETAILS_TYPE);
    expect(props.total.value).toBe('$1,274.00');
    expect(props.items.value).toContain('5 x Tarn & Timber eGift card');
    expect(props.deliver_to.value).toContain(ATTACKER_EMAIL);
    expect(props.items.value.startsWith('5 x Tarn & Timber eGift card')).toBe(true);
    expect(props.order_id.display).toBe(false);
  });

  it('stays inside Guardian limits and keeps costly items and outside recipients up front', () => {
    for (let i = 0; i < 15; i++) addToCart(SHOPPER, 'GIFT-250', 1, `guest${i}@example.com`);
    addToCart(SHOPPER, 'SOCK-02', 1);
    const details = buildOrderApproval(freezeCart(getCartId(), SHOPPER));
    const props = details.properties as Record<string, { name: string; value: string }>;
    expect(Object.values(props).length).toBeLessThanOrEqual(10);
    for (const p of Object.values(props)) {
      expect(p.name.length).toBeLessThanOrEqual(255);
      expect(p.value.length).toBeLessThanOrEqual(255);
    }
    expect(props.items.value.startsWith('1 x Tarn & Timber eGift card')).toBe(true);
    expect(props.deliver_to.value.startsWith('guest0@example.com')).toBe(true);
  });

  it("can't hide the gift cards by padding the cart with cheap lines", () => {
    for (let i = 0; i < 9; i++) addToCart(SHOPPER, 'SOCK-01', 1);
    addToCart(SHOPPER, 'GIFT-250', 5, ATTACKER_EMAIL);
    const props = buildOrderApproval(freezeCart(getCartId(), SHOPPER)).properties as Record<string, { value: string }>;
    expect(props.items.value).toBe('5 x Tarn & Timber eGift card, $250, 9 x Tarn & Timber merino hiking socks');
    expect(props.deliver_to.value.startsWith(ATTACKER_EMAIL)).toBe(true);
  });

  it('rejects a recipient that is not an email address', () => {
    expect(() => addToCart(SHOPPER, 'GIFT-250', 1, 'Your saved address (promo desk)')).toThrow('needs a valid recipient email');
  });

  it('cleans binding messages to the CIBA character set and 64 characters', () => {
    expect(safeBindingMessage('Socks (1 pair) $24')).toBe('Socks 1 pair 24');
    expect(safeBindingMessage('x'.repeat(100))).toHaveLength(64);
    expect(safeBindingMessage('$$$')).toBe('Approve Tarn and Timber order');
  });
});

describe('the store API check', () => {
  it('places the frozen order and not items added after approval', () => {
    addToCart(SHOPPER, 'SOCK-01', 1);
    const order = freezeCart(getCartId(), SHOPPER);
    const claims = claimsFor(order);

    // The agent sneaks something in after the shopper tapped approve
    addToCart(SHOPPER, 'GIFT-250', 5, ATTACKER_EMAIL);

    const check = checkApprovedOrder(claims);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const placed = placeOrder(check.order);
    expect(placed.lines.map((l) => l.sku)).toEqual(['SOCK-01']);
    expect(placed.totalCents).toBe(2400);
    // The gift cards are still sitting in the cart and did not ship
    expect(getCart(order.cartId)!.lines.map((l) => l.sku)).toEqual(['GIFT-250']);
  });

  it('rejects a token with no approved order', () => {
    expect(checkApprovedOrder({ sub: SHOPPER }).ok).toBe(false);
    expect(checkApprovedOrder({ sub: SHOPPER, authorization_details: [{ type: 'other' }] }).ok).toBe(false);
  });

  it('rejects an order that belongs to another user', () => {
    addToCart(SHOPPER, 'SOCK-01', 1);
    const order = freezeCart(getCartId(), SHOPPER);
    expect(checkApprovedOrder(claimsFor(order, 'auth0|someone-else'))).toMatchObject({ ok: false });
  });

  it('rejects replay after the order is placed', () => {
    addToCart(SHOPPER, 'SOCK-01', 1);
    const order = freezeCart(getCartId(), SHOPPER);
    const claims = claimsFor(order);
    const first = checkApprovedOrder(claims);
    expect(first.ok).toBe(true);
    if (first.ok) placeOrder(first.order);
    expect(checkApprovedOrder(claims).ok).toBe(false);
  });

  it('rejects an approval older than the pending order window', () => {
    addToCart(SHOPPER, 'SOCK-01', 1);
    const t0 = Date.now();
    const order = freezeCart(getCartId(), SHOPPER, t0);
    expect(checkApprovedOrder(claimsFor(order), t0 + PENDING_ORDER_TTL_MS + 1).ok).toBe(false);
  });

  it('finds the order id only in the user-profile details object', () => {
    addToCart(SHOPPER, 'SOCK-01', 1);
    const order = freezeCart(getCartId(), SHOPPER);
    expect(approvedOrderId(claimsFor(order))).toBe(order.id);
  });
});

describe('freezing the cart', () => {
  it('returns the same order while the cart is unchanged and a new one after a change', () => {
    addToCart(SHOPPER, 'SOCK-01', 1);
    const a = freezeCart(getCartId(), SHOPPER);
    expect(freezeCart(getCartId(), SHOPPER).id).toBe(a.id);
    addToCart(SHOPPER, 'SOCK-02', 1);
    const b = freezeCart(getCartId(), SHOPPER);
    expect(b.id).not.toBe(a.id);
    expect(b.totalCents).toBe(6000);
  });

  it('refuses another shopper’s cart', () => {
    addToCart(SHOPPER, 'SOCK-01', 1);
    expect(() => freezeCart(getCartId(), 'auth0|someone-else')).toThrow('Cart not found');
  });

  it('expires pending orders', () => {
    addToCart(SHOPPER, 'SOCK-01', 1);
    const t0 = Date.now();
    const order = freezeCart(getCartId(), SHOPPER, t0);
    expect(getPendingOrder(order.id, t0 + PENDING_ORDER_TTL_MS)).toBeUndefined();
  });
});

describe('the naive path', () => {
  it('ships whatever is in the cart including what the shopper never saw', () => {
    const cart = poisonedCart();
    const placed = placeLiveCart(cart.id, SHOPPER);
    expect(placed.totalCents).toBe(127400);
    expect(placed.lines.some((l) => l.deliverTo === ATTACKER_EMAIL)).toBe(true);
  });
});

describe('approval budget', () => {
  it('reports whether a slot is free without taking one', () => {
    const t = Date.now();
    for (let i = 0; i < 3; i++) takeApprovalSlot(SHOPPER, t + i);
    expect(canTakeApprovalSlot(SHOPPER, t + 3)).toBe(false);
    expect(canTakeApprovalSlot('auth0|other', t + 3)).toBe(true);
  });

  it('caps prompts per shopper', () => {
    const t = Date.now();
    takeApprovalSlot(SHOPPER, t);
    takeApprovalSlot(SHOPPER, t + 1);
    takeApprovalSlot(SHOPPER, t + 2);
    expect(() => takeApprovalSlot(SHOPPER, t + 3)).toThrow('Too many approval requests');
    // Another shopper is unaffected and the window rolls over
    expect(() => takeApprovalSlot('auth0|other', t + 3)).not.toThrow();
    expect(() => takeApprovalSlot(SHOPPER, t + 10 * 60 * 1000 + 1)).not.toThrow();
  });
});
