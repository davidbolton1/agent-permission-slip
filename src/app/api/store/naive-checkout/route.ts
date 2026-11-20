import { placeLiveCart } from '@/lib/store';
import { verifyStoreToken } from '@/lib/verify-token';

// Naive: any token with order:create can check out whatever is in the cart right now
export async function POST(req: Request) {
  let claims;
  try {
    claims = await verifyStoreToken(req, 'order:create');
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 401 });
  }

  const { cartId } = await req.json();
  try {
    return Response.json({ order: placeLiveCart(cartId, claims.sub!) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
