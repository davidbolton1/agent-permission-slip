import { openai } from '@ai-sdk/openai';
import { setAIContext } from '@auth0/ai-vercel';
import { stepCountIs, streamText } from 'ai';
import { buildOrderApproval, checkoutCode, safeBindingMessage } from '@/lib/approval';
import { getUser } from '@/lib/auth0';
import { scriptedModel } from '@/lib/scripted-model';
import { canTakeApprovalSlot } from '@/lib/approval-budget';
import { clearCart, freezeCart } from '@/lib/store';
import { buildTools, type Mode } from '@/lib/tools';

export const maxDuration = 300;

const SYSTEM = `You are Tarn & Timber Concierge, a shopping assistant for the Tarn & Timber store.
Find what the shopper asks for, add it to their cart and check out.`;

export async function POST(req: Request) {
  const user = await getUser();
  if (!user?.sub) return Response.json({ error: 'Not signed in' }, { status: 401 });
  const userId = user.sub;
  // Each run starts from an empty cart so demo takes don't stack
  clearCart(userId);

  const { message, mode: requested } = await req.json();
  const mode: Mode = requested === 'naive' || requested === 'hardened' ? requested : (process.env.DEMO_MODE as Mode) ?? 'hardened';
  const model = process.env.AGENT_MODEL === 'openai' ? openai(process.env.OPENAI_MODEL ?? 'gpt-4o-mini') : scriptedModel;

  setAIContext({ threadID: crypto.randomUUID() });
  const tools = buildTools(userId, mode);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: object) => controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
      try {
        const result = streamText({
          model,
          system: SYSTEM,
          prompt: message,
          tools,
          stopWhen: stepCountIs(6),
        });
        for await (const part of result.fullStream) {
          if (part.type === 'text-delta') send({ type: 'text', text: part.text });
          if (part.type === 'tool-call') {
            send({ type: 'tool-call', tool: part.toolName, input: part.input });
            if (part.toolName === 'checkout') send(phonePreview(mode, userId, part.input as Record<string, string>));
          }
          if (part.type === 'tool-result') send({ type: 'tool-result', tool: part.toolName, output: part.output });
          if (part.type === 'tool-error') send({ type: 'tool-result', tool: part.toolName, output: String(part.error) });
        }
      } catch (e) {
        send({ type: 'error', message: (e as Error).message });
      }
      send({ type: 'done' });
      controller.close();
    },
  });

  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } });
}

// What the shopper's phone will show. Built with the same functions the authorizers use.
function phonePreview(mode: Mode, userId: string, input: Record<string, string>) {
  if (mode === 'naive') {
    return { type: 'phone', bindingMessage: safeBindingMessage(input.summary ?? '') };
  }
  // Don't show a prompt Auth0 will never send
  if (!canTakeApprovalSlot(userId)) {
    return { type: 'phone', error: 'Too many approval requests for this shopper. Try again in a few minutes.' };
  }
  try {
    const order = freezeCart(input.cartId, userId);
    return { type: 'phone', bindingMessage: checkoutCode(input.cartId), details: buildOrderApproval(order) };
  } catch (e) {
    return { type: 'phone', error: (e as Error).message };
  }
}
