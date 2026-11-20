import { Auth0AI } from '@auth0/ai-vercel';
import { AccessDeniedInterrupt } from '@auth0/ai/interrupts';
import { buildOrderApproval, checkoutCode, safeBindingMessage } from './approval';
import { takeApprovalSlot } from './approval-budget';
import { getUser, requireUserId } from './auth0';
import { freezeCart } from './store';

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
  userID: async () => (await getUser())?.sub as string,
  bindingMessage: async ({ summary }) => safeBindingMessage(summary),
  scopes: ['openid', 'order:create'],
  audience: process.env.STORE_API_AUDIENCE!,
  onAuthorizationRequest: waitForShopper,
  onUnauthorized,
});

// HARDENED: the server freezes the cart and writes the prompt from the frozen order
export const withPurchaseApproval = auth0AI.withAsyncAuthorization({
  userID: async () => (await getUser())?.sub as string,
  bindingMessage: async ({ cartId }) => checkoutCode(cartId),
  authorizationDetails: async ({ cartId }) => {
    const userId = await requireUserId();
    const order = freezeCart(cartId, userId);
    takeApprovalSlot(userId);
    return [buildOrderApproval(order)];
  },
  scopes: ['openid', 'order:create'],
  audience: process.env.STORE_API_AUDIENCE!,
  onAuthorizationRequest: waitForShopper,
  onUnauthorized,
});
