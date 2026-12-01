import type { AuthorizationDetails } from '@auth0/ai';
import { formatUsd, getPendingOrder, SAVED_ADDRESS, shortRef, type Order } from './store';

// The one authorization_details type Guardian push knows how to render
export const ORDER_DETAILS_TYPE = 'urn:auth0:schemas:authorization-details:v1:user-profile';

// Auth0 limits for non-email channels: 255 characters per name or value and 10 properties
const MAX_VALUE = 255;
const clip = (s: string) => (s.length <= MAX_VALUE ? s : `${s.slice(0, MAX_VALUE - 1)}…`);

// CIBA binding messages are short and use a narrow character set.
// Keep letters, digits, spaces and + - _ . , : # and cap at 64.
export function safeBindingMessage(text: string) {
  const cleaned = text
    .replace(/[^A-Za-z0-9 +\-_.,:#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 64).trim() || 'Approve Tarn and Timber order';
}

// Shown in the demo's agent panel and on the phone so the shopper can match the two
export const checkoutCode = (cartId: string) => safeBindingMessage(`Tarn and Timber checkout ${shortRef(cartId)}`);

// Most expensive lines first so the limit can't hide the costly ones
export function itemSummary(order: Order) {
  const ranked = [...order.lines].sort((a, b) => b.qty * b.unitCents - a.qty * a.unitCents);
  return clip(ranked.map((l) => `${l.qty} x ${l.name}`).join(', '));
}

// Outside recipients first since they're the ones the shopper needs to see
export function destinations(order: Order) {
  const unique = [...new Set(order.lines.map((l) => l.deliverTo))];
  unique.sort((a, b) => Number(a === SAVED_ADDRESS) - Number(b === SAVED_ADDRESS));
  return clip(unique.join(' + '));
}

// Every word the shopper sees comes from the frozen order and nothing comes from the model
export function buildOrderApproval(order: Order): AuthorizationDetails {
  return {
    type: ORDER_DETAILS_TYPE, // 'urn:auth0:schemas:authorization-details:v1:user-profile'
    instruction: 'Check the total and who receives it before you approve',
    properties: {
      total: { display: true, name: 'Total', display_order: 1, value: formatUsd(order.totalCents) },
      items: { display: true, name: 'Items', display_order: 2, value: itemSummary(order) },
      deliver_to: { display: true, name: 'Delivers to', display_order: 3, value: destinations(order) },
      payment: { display: true, name: 'Payment', display_order: 4, value: `Card ending ${order.cardLast4}` },
      order_id: { display: false, name: 'Order', value: order.id },
    },
  };
}

type Claims = { sub?: unknown; authorization_details?: unknown };

export function approvedOrderId(claims: Claims): string | undefined {
  const details = Array.isArray(claims.authorization_details) ? claims.authorization_details : [];
  const approved = details.find((d) => d?.type === ORDER_DETAILS_TYPE);
  const value = approved?.properties?.order_id?.value;
  return typeof value === 'string' ? value : undefined;
}

export type ApprovalCheck =
  | { ok: true; order: Order }
  | { ok: false; status: 403; reason: string };

// What the store API runs before it places anything
export function checkApprovedOrder(claims: Claims, now = Date.now()): ApprovalCheck {
  const orderId = approvedOrderId(claims); // order_id from the user-profile authorization_details
  if (!orderId) return { ok: false, status: 403, reason: 'Token carries no approved order' };
  const order = getPendingOrder(orderId, now); // still pending and under five minutes old
  if (!order) return { ok: false, status: 403, reason: 'Approved order is unknown, expired or already placed' };
  if (order.userId !== claims.sub) return { ok: false, status: 403, reason: 'Approved order belongs to someone else' };
  return { ok: true, order };
}
