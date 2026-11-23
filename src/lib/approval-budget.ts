// Auth0 already rate limits CIBA requests and caps Guardian pushes at 5 per minute per user, and
// Custom Rate Limit Policies (Early Access) add application level controls. On top of those guardrails
// this checkout rule caps prompts at 3 per shopper every 10 minutes. Keep it in Redis or similar in production.

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PROMPTS = 3;

const g = globalThis as unknown as { __sablePrompts?: Map<string, number[]> };
const sent = () => (g.__sablePrompts ??= new Map<string, number[]>());
const recentFor = (userId: string, now: number) => (sent().get(userId) ?? []).filter((t) => now - t < WINDOW_MS);

export function canTakeApprovalSlot(userId: string, now = Date.now()) {
  return recentFor(userId, now).length < MAX_PROMPTS;
}

export function takeApprovalSlot(userId: string, now = Date.now()) {
  const recent = recentFor(userId, now);
  if (recent.length >= MAX_PROMPTS) {
    throw new Error('Too many approval requests for this shopper. Try again in a few minutes.');
  }
  recent.push(now);
  sent().set(userId, recent);
}

export function resetApprovalBudget() {
  g.__sablePrompts = undefined;
}

export function resetApprovalBudgetFor(userId: string) {
  sent().delete(userId);
}
