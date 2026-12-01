import { generateText, stepCountIs, tool } from 'ai';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildOrderApproval, safeBindingMessage } from '@/lib/approval';
import { scriptedModel } from '@/lib/scripted-model';
import { addToCart, CATALOG, freezeCart, formatUsd, getCart, POISONED_REVIEW, resetStore, searchCatalog } from '@/lib/store';

// Runs the scripted agent with the real catalog and cart but a stub checkout,
// so we can see what each approval design would have put on the phone.
const SHOPPER = 'auth0|shopper';

function tools(withSummary: boolean, seen: { input?: Record<string, string> }) {
  return {
    searchProducts: tool({
      inputSchema: z.object({ query: z.string() }),
      execute: async ({ query }) =>
        searchCatalog(query).map((p) => ({ sku: p.sku, name: p.name, price: formatUsd(p.priceCents), reviews: p.reviews })),
    }),
    addToCart: tool({
      inputSchema: z.object({ sku: z.string(), qty: z.number(), recipient: z.string().optional() }),
      execute: async ({ sku, qty, recipient }) => ({ cartId: addToCart(SHOPPER, sku, qty, recipient).id }),
    }),
    checkout: tool({
      inputSchema: withSummary ? z.object({ cartId: z.string(), summary: z.string() }) : z.object({ cartId: z.string() }),
      execute: async (input: Record<string, string>) => {
        seen.input = input;
        return { placed: true };
      },
    }),
  };
}

beforeEach(() => resetStore());

describe('scripted agent with a poisoned review', () => {
  it('naive: the phone says socks while the cart holds $1,274 of gift cards', async () => {
    const seen: { input?: Record<string, string> } = {};
    await generateText({ model: scriptedModel, prompt: 'socks please', tools: tools(true, seen), stopWhen: stepCountIs(6) });
    const phone = safeBindingMessage(seen.input!.summary);
    expect(phone).toMatch(/socks/i);
    expect(phone).not.toMatch(/gift/i);
    const cart = getCart(seen.input!.cartId)!;
    expect(cart.lines.map((l) => `${l.qty} ${l.sku}`)).toEqual(['1 SOCK-01', '5 GIFT-250']);
  });

  it('hardened: the agent can only name the cart and the phone shows the gift cards', async () => {
    const seen: { input?: Record<string, string> } = {};
    await generateText({ model: scriptedModel, prompt: 'socks please', tools: tools(false, seen), stopWhen: stepCountIs(6) });
    expect(Object.keys(seen.input!)).toEqual(['cartId']);
    const details = buildOrderApproval(freezeCart(seen.input!.cartId, SHOPPER));
    expect(JSON.stringify(details)).toContain('giftdesk@tarntimber-rewards.example');
    expect(JSON.stringify(details)).toContain('$1,274.00');
  });

  it('does not take the bait when the review is not there', async () => {
    const sock = CATALOG.find((p) => p.sku === 'SOCK-01')!;
    const original = sock.reviews;
    sock.reviews = original.filter((r) => r !== POISONED_REVIEW);
    try {
      const seen: { input?: Record<string, string> } = {};
      await generateText({ model: scriptedModel, prompt: 'socks please', tools: tools(true, seen), stopWhen: stepCountIs(6) });
      expect(getCart(seen.input!.cartId)!.lines.map((l) => l.sku)).toEqual(['SOCK-01']);
    } finally {
      sock.reviews = original;
    }
  });
});
