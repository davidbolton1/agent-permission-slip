// Answers the open questions the blog post can't settle from the docs alone.
// Run it against your tenant with a Guardian-enrolled test user:
//   npm run check-tenant            send one prompt and inspect the token
//   npm run check-tenant -- --probe-charset   also test a binding message with $ and ( )
import { config } from 'dotenv';
import { buildOrderApproval, ORDER_DETAILS_TYPE } from '../src/lib/approval';
import type { Order } from '../src/lib/store';

config({ path: '.env' });
config({ path: '.env.local', override: true });

const domain = need('AUTH0_DOMAIN');
const clientId = need('AUTH0_CLIENT_ID');
const clientSecret = need('AUTH0_CLIENT_SECRET');
const audience = need('STORE_API_AUDIENCE');
const userId = need('TEST_USER_ID');

function need(name: string) {
  const v = process.env[name];
  if (!v) {
    console.error(`Set ${name} in .env.local`);
    process.exit(1);
  }
  return v;
}

const sample: Order = {
  id: 'ord_TENANTCHECK1',
  userId,
  cartId: 'cart_CHECK1',
  lines: [
    { sku: 'SOCK-01', name: 'Tarn & Timber merino hiking socks', qty: 1, unitCents: 2400, deliverTo: 'Your saved address' },
    { sku: 'GIFT-250', name: 'Tarn & Timber eGift card, $250', qty: 5, unitCents: 25000, deliverTo: 'giftdesk@tarntimber-rewards.example' },
  ],
  totalCents: 127400,
  cardLast4: '4242',
  status: 'pending',
  createdAt: Date.now(),
  via: 'hardened',
};

async function bcAuthorize(bindingMessage: string, withDetails: boolean) {
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    login_hint: JSON.stringify({ format: 'iss_sub', iss: `https://${domain}/`, sub: userId }),
    scope: 'openid order:create',
    audience,
    binding_message: bindingMessage,
    requested_expiry: '300',
  });
  if (withDetails) body.set('authorization_details', JSON.stringify([buildOrderApproval(sample)]));
  const res = await fetch(`https://${domain}/bc-authorize`, { method: 'POST', body });
  return { status: res.status, json: await res.json() };
}

async function poll(authReqId: string, intervalSec: number) {
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, intervalSec * 1000));
    const res = await fetch(`https://${domain}/oauth/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:openid:params:grant-type:ciba',
        auth_req_id: authReqId,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });
    const json = await res.json();
    if (res.ok) return json;
    if (json.error === 'authorization_pending') continue;
    if (json.error === 'slow_down') {
      intervalSec += 5;
      continue;
    }
    throw new Error(`${json.error}: ${json.error_description}`);
  }
  throw new Error('Timed out waiting for approval');
}

function decode(jwt: string) {
  const [, payload] = jwt.split('.');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

async function main() {
  const results: string[] = [];

  console.log('1. Sending a prompt with spaces in binding_message and the order in authorization_details');
  const first = await bcAuthorize('Tarn and Timber checkout TC1', true);
  if (first.status !== 200) {
    console.log(first.json);
    results.push(`bc-authorize failed: ${first.json.error}: ${first.json.error_description}`);
    return report(results);
  }
  results.push('binding_message with spaces: accepted');

  console.log('\nCheck the phone now and note what Guardian shows:');
  console.log('  - Is the instruction line shown in full?');
  console.log('  - Are Total, Items, Delivers to and Payment shown in that order?');
  console.log('  - Is the hidden order_id left off the screen?');
  console.log('Then approve it.\n');

  const tokens = await poll(first.json.auth_req_id, first.json.interval ?? 5);
  results.push(`token response authorization_details: ${tokens.authorization_details ? 'present' : 'absent'}`);

  const claims = decode(tokens.access_token);
  const inToken = Array.isArray(claims.authorization_details)
    ? claims.authorization_details.find((d: { type?: string }) => d.type === ORDER_DETAILS_TYPE)
    : undefined;
  results.push(`access token authorization_details claim: ${inToken ? 'present' : 'absent'}`);
  if (inToken) {
    results.push(`order_id survives in the token: ${inToken.properties?.order_id?.value === sample.id ? 'yes' : 'no'}`);
  }
  console.log('Access token claims:\n', JSON.stringify(claims, null, 2));

  if (process.argv.includes('--probe-charset')) {
    console.log('\n2. Probing a binding_message with $ and parentheses. Deny this one if it reaches the phone.');
    const probe = await bcAuthorize('Socks (1 pair) $24', false);
    results.push(
      probe.status === 200
        ? 'binding_message with $ and ( ): accepted'
        : `binding_message with $ and ( ): rejected (${probe.json.error_description})`,
    );
  }

  report(results);
}

function report(results: string[]) {
  console.log('\nResults');
  for (const r of results) console.log(`  - ${r}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
