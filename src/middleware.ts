import { NextResponse, type NextRequest } from 'next/server';
import { auth0 } from './lib/auth0';

export async function middleware(request: NextRequest) {
  const authRes = await auth0.middleware(request);
  if (request.nextUrl.pathname.startsWith('/auth')) return authRes;

  // The store API uses bearer tokens and not the session cookie
  if (request.nextUrl.pathname.startsWith('/api/store/checkout') || request.nextUrl.pathname.startsWith('/api/store/naive-checkout')) {
    return NextResponse.next();
  }

  const session = await auth0.getSession(request);
  if (!session) {
    if (request.nextUrl.pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    }
    return NextResponse.redirect(new URL('/auth/login', request.url));
  }
  return authRes;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
