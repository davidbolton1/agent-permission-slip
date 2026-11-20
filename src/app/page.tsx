import { auth0 } from '@/lib/auth0';
import Demo from './demo';

export default async function Page() {
  const session = await auth0.getSession();
  const defaultMode = process.env.DEMO_MODE === 'naive' ? 'naive' : 'hardened';
  return <Demo userName={session?.user.name ?? 'Shopper'} defaultMode={defaultMode} />;
}
