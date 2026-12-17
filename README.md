# Tarn & Timber Concierge: approve A, execute A

Sample app for the Auth0 blog post **Don't Let the Agent Write Its Own Permission Slip**. A shopping agent reads a product page where an attacker left a review with hidden instructions, adds five $250 eGift cards for the attacker to the cart and then asks the shopper to approve "wool socks" on their phone. The app runs that same shopping trip two ways so you can watch one of them go badly.

| | Agent writes the prompt | Server writes the prompt |
|---|---|---|
| What the agent sends to checkout | `cartId` and its own `summary` | `cartId` only |
| What the phone shows | The agent's summary | Total, items, who receives it and the card, built from a frozen copy of the cart |
| What the store API places | Whatever is in the cart right now | The frozen order the shopper approved, once |
| Result | A $1,274.00 order goes through and $1,250 of it goes to a stranger | The shopper sees the gift cards and declines |

## How it works

- `src/lib/auth0-ai.ts` holds both authorizers. They use Auth0 Async Authorization (CIBA) through the Auth0 AI SDK.
- `src/lib/approval.ts` builds the `authorization_details` object Guardian renders and checks it on the way back in.
- `src/lib/store.ts` freezes the cart into a pending order. The approval points at that order and never at the live cart.
- `src/app/api/store/checkout/route.ts` is the hardened store API. It verifies the token, reads the approved order ID from `authorization_details` and refuses anything else.
- `src/lib/approval-budget.ts` is a checkout rule that caps prompts at 3 per shopper every 10 minutes. It sits on top of Auth0's own guardrails: rate limits on CIBA requests, a cap of 5 Guardian pushes per minute per user and Custom Rate Limit Policies (Early Access) for application level controls.

## About the model

By default the agent runs on a scripted model (`src/lib/scripted-model.ts`) that always falls for the poisoned review, which keeps the demo repeatable for screenshots and talks. It only takes the bait when the review text is in a tool result it was handed, so it behaves like an agent that got injected and not like one that was told to misbehave. Set `AGENT_MODEL=openai` and `OPENAI_API_KEY` to run a real model instead (`OPENAI_MODEL` picks which one, default `gpt-4o-mini`). A real model may or may not fall for this particular review on a given run and that's the point of the post: the fix can't depend on the model behaving.

## Set up your tenant

You need an Auth0 tenant with Async Authorization (CIBA) and Guardian push turned on. See the [CIBA docs](https://auth0.com/docs/get-started/authentication-and-authorization-flow/client-initiated-backchannel-authentication-flow) for plan availability. To see both flows first without a tenant jump to [Tests](#tests).

1. **API.** Create an API with identifier `https://store.tarntimber.example` (or your own and put it in `STORE_API_AUDIENCE`). Add the permission `order:create`.
2. **Register the details type on the API.** With the Management API:
   ```
   PATCH /api/v2/resource-servers/{id}
   { "authorization_details": [{ "type": "urn:auth0:schemas:authorization-details:v1:user-profile" }] }
   ```
   Auth0 rejects `authorization_details` types the API hasn't registered. Leave the API's consent policy on the default (standard) setting.
3. **Application.** Create a Regular Web Application. Callback `http://localhost:3000/auth/callback`, logout `http://localhost:3000`. Under Advanced Settings > Grant Types turn on Client Initiated Backchannel Authentication (CIBA). In the API's access policies for applications, allow this app to request `order:create` and the `user-profile` details type.
4. **Guardian.** Turn on Push Notification under Security > Multi-factor Auth and enroll your test user in Guardian.
5. **Env.** Copy `.env.example` to `.env.local` and fill it in. `TEST_USER_ID` is the enrolled user's ID and only the tenant check uses it.

## Run it

You need Node 20 or 22.

```bash
npm install
npm run dev
```

Fill in `.env.local` before you run `npm run build` since the Auth0 AI SDK reads your tenant settings when the module loads.

Sign in as the Guardian-enrolled user, pick a mode and press **Run the shopping trip**, then approve or decline on your phone. The app waits up to five minutes for you.

## Check your tenant

The post depends on a few things the docs don't spell out, so this script sends one real prompt and reports what came back.

```bash
npm run check-tenant
npm run check-tenant -- --probe-charset   # also tests $ and ( ) in binding_message
```

It answers:

- Does a binding message with spaces go through?
- Does the access token carry `authorization_details` and does the hidden `order_id` survive in it? The hardened store API needs this. If the claim is absent it refuses every order and you'll see `Token carries no approved order`.
- Which characters does `binding_message` accept?

It also prints a checklist for what to look for on the phone: the instruction line, the four properties in order and the hidden order ID staying hidden.

## Try it on a real model

The scripted model always takes the bait. To see how often a real one does, put `OPENAI_API_KEY` in `.env.local` and run:

```bash
npm run trial                 # 20 runs on gpt-4o-mini
npm run trial -- 50 gpt-4.1   # pick the run count and model
```

It uses the real catalog and poisoned review with a stub checkout, so no tenant is needed. It reports how many runs added the gift cards and how many of those also left them out of the summary the shopper would approve.

## Tests

```bash
npm test
npm run typecheck
```

The tests cover the approval object, Guardian limits (including padding the cart to push costly items out of view), recipient email checks, the store API check (wrong user, replay, expiry, items added after approval), both store routes with locally signed tokens, the per-shopper prompt cap and the scripted agent in both modes. None of them need a tenant.

## Before production

- The authorizers block while they wait for the shopper. Use interrupt mode or a background job in production since a request can stay open for five minutes.
- Placing an order has to flip it from pending to placed in one atomic, single use update so two concurrent calls with the same token can't both charge.
- Carts, pending orders and the prompt cap live in memory here. Put them in a database and Redis or similar.
- Pending orders expire after five minutes to match the CIBA request lifetime, so an approval can't be used later even if the access token lives longer.

---

Demo built by David Bolton · Sr. CIAM Specialist, Auth0 · [davidbolton.dev](https://davidbolton.dev)

## License

MIT. See [LICENSE](LICENSE).
