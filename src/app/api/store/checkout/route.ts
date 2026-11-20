import { checkApprovedOrder } from '@/lib/approval';
import { placeOrder } from '@/lib/store';
import { verifyStoreToken } from '@/lib/verify-token';

// Hardened: place exactly the order the shopper approved and nothing the agent sends
export async function POST(req: Request) {
  let claims;
  try {
    claims = await verifyStoreToken(req, 'order:create');
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 401 });
  }

  const check = checkApprovedOrder(claims);
  if (!check.ok) return Response.json({ error: check.reason }, { status: check.status });

  return Response.json({ order: placeOrder(check.order) });
}
