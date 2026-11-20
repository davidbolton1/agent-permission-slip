// Auth0 rate limits CIBA per IP address and Custom Rate Limit Policies (Early Access) add limits per
// application, but nothing caps how many prompts one shopper gets so the app does that itself. A real deployment keeps this in Redis or similar.

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PROMPTS = 3;

const g = globalThis as unknown as { __sablePrompts?: Map<string, number[]> };
const sent = () => (g.__sablePrompts ??= new Map<string, number[]>());

export function takeApprovalSlot(userId: string, now = Date.now()) {
  const recent = (sent().get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PROMPTS) {
    throw new Error('Too many approval requests for this shopper. Try again in a few minutes.');
  }
  recent.push(now);
  sent().set(userId, recent);
}

export function resetApprovalBudget() {
  g.__sablePrompts = undefined;
}
