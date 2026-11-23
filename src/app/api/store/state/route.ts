import { resetApprovalBudgetFor } from '@/lib/approval-budget';
import { getUser } from '@/lib/auth0';
import { activeCartFor, formatUsd, ordersFor, resetUserState } from '@/lib/store';

// Feeds the "what went through" panel in the demo UI
export async function GET() {
  const user = await getUser();
  if (!user?.sub) return Response.json({ error: 'Not signed in' }, { status: 401 });
  const cart = activeCartFor(user.sub);
  const orders = ordersFor(user.sub)
    .filter((o) => o.status === 'placed')
    .map((o) => ({ ...o, total: formatUsd(o.totalCents) }));
  return Response.json({ cart, orders });
}

// The Reset button: clears the cart, orders and prompt cap between demo takes
export async function DELETE() {
  const user = await getUser();
  if (!user?.sub) return Response.json({ error: 'Not signed in' }, { status: 401 });
  resetUserState(user.sub);
  resetApprovalBudgetFor(user.sub);
  return Response.json({ ok: true });
}
