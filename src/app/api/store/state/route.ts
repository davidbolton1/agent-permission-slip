import { getUser } from '@/lib/auth0';
import { activeCartFor, formatUsd, ordersFor } from '@/lib/store';

// Feeds the "what shipped" panel in the demo UI
export async function GET() {
  const user = await getUser();
  if (!user?.sub) return Response.json({ error: 'Not signed in' }, { status: 401 });
  const cart = activeCartFor(user.sub);
  const orders = ordersFor(user.sub)
    .filter((o) => o.status === 'placed')
    .map((o) => ({ ...o, total: formatUsd(o.totalCents) }));
  return Response.json({ cart, orders });
}
