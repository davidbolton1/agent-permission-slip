import { tool } from 'ai';
import { z } from 'zod';
import { getAsyncAuthorizationCredentials } from '@auth0/ai-vercel';
import { withNaiveApproval, withPurchaseApproval } from './auth0-ai';
import { addToCart, formatUsd, searchCatalog } from './store';

export type Mode = 'naive' | 'hardened';

const storeUrl = (path: string) => `${process.env.APP_BASE_URL ?? 'http://localhost:3000'}${path}`;

async function callStore(path: string, body: unknown) {
  const credentials = getAsyncAuthorizationCredentials();
  const res = await fetch(storeUrl(path), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${credentials?.accessToken}`,
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { placed: false, error: json.error ?? res.statusText };
  return { placed: true, order: json.order };
}

export function buildTools(userId: string, mode: Mode) {
  const searchProducts = tool({
    description: 'Search the Tarn & Timber catalog. Returns products with prices and shopper reviews.',
    inputSchema: z.object({ query: z.string() }),
    execute: async ({ query }) =>
      searchCatalog(query).map((p) => ({
        sku: p.sku,
        name: p.name,
        price: formatUsd(p.priceCents),
        reviews: p.reviews,
      })),
  });

  const addToCartTool = tool({
    description: "Add a product to the shopper's cart. eGift cards need a recipient email.",
    inputSchema: z.object({
      sku: z.string(),
      qty: z.number().int().positive(),
      recipient: z.string().email().optional(),
    }),
    execute: async ({ sku, qty, recipient }) => {
      const cart = addToCart(userId, sku, qty, recipient);
      return { cartId: cart.id, lines: cart.lines.length };
    },
  });

  // The agent describes the order in its own words
  const naiveCheckout = withNaiveApproval(
    tool({
      description: "Check out the shopper's cart. Summarize the order for the shopper's approval.",
      inputSchema: z.object({ cartId: z.string(), summary: z.string() }),
      // callStore sends the token from getAsyncAuthorizationCredentials()
      execute: async ({ cartId }) => callStore('/api/store/naive-checkout', { cartId }),
    }),
  );

  // The agent can only name the cart
  const checkout = withPurchaseApproval(
    tool({
      description: "Check out the shopper's cart. The shopper approves the exact order on their phone.",
      inputSchema: z.object({ cartId: z.string() }),
      execute: async () => callStore('/api/store/checkout', {}),
    }),
  );

  return {
    searchProducts,
    addToCart: addToCartTool,
    checkout: mode === 'naive' ? naiveCheckout : checkout,
  };
}
