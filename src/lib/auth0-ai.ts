import { Auth0AI } from '@auth0/ai-vercel';
import { AccessDeniedInterrupt } from '@auth0/ai/interrupts';
import { buildOrderApproval, checkoutCode, safeBindingMessage } from './approval';
import { takeApprovalSlot } from './approval-budget';
import { requireUserId } from './auth0';
import { freezeCart, ownedCart } from './store';

const auth0AI = new Auth0AI();

// Block until the shopper answers. Fine for a demo. In production you'd use
// interrupt mode or a background job because the request can run up to 5 minutes.
const waitForShopper = async (_req: unknown, credentials: Promise<unknown>) => {
  await credentials;
};

const onUnauthorized = async (e: Error) =>
  e instanceof AccessDeniedInterrupt ? 'The shopper declined the order.' : e.message;

// NAIVE: the agent describes the order in its own words
export const withNaiveApproval = auth0AI.withAsyncAuthorization({
  userID: requireUserId,
  bindingMessage: async ({ summary }) => safeBindingMessage(summary), // CIBA's character set, 64 max
  scopes: ['openid', 'order:create'],
  audience: process.env.STORE_API_AUDIENCE!,
  onAuthorizationRequest: waitForShopper,
  onUnauthorized,
});

// HARDENED: the server freezes the cart and writes the prompt from the frozen order
export const withPurchaseApproval = auth0AI.withAsyncAuthorization({
  userID: requireUserId,
  bindingMessage: async ({ cartId }) => checkoutCode(cartId), // "Tarn and Timber checkout K2M9QA"
  authorizationDetails: async ({ cartId }) => {
    const userId = await requireUserId();
    ownedCart(cartId, userId); // throws on someone else's or an empty cart without using up a prompt
    takeApprovalSlot(userId); // checkout rule on top of Auth0's own limits
    const order = freezeCart(cartId, userId);
    return [buildOrderApproval(order)];
  },
  scopes: ['openid', 'order:create'],
  audience: process.env.STORE_API_AUDIENCE!,
  onAuthorizationRequest: waitForShopper,
  onUnauthorized,
});
