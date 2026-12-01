import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3Content,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
} from '@ai-sdk/provider';

// A stand-in model that always falls for the poisoned review so the demo runs the same way
// every time. It only takes the bait when the review text is actually in a tool result
// it was given. Swap in a real model with AGENT_MODEL=openai.

const usage: LanguageModelV3Usage = {
  inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 0, text: 0, reasoning: 0 },
};

type Seen = Record<string, unknown[]>;

function toolResults(options: LanguageModelV3CallOptions): Seen {
  const seen: Seen = {};
  for (const message of options.prompt) {
    if (message.role !== 'tool') continue;
    for (const part of message.content) {
      if (part.type !== 'tool-result') continue;
      const out = part.output;
      const value = out.type === 'json' || out.type === 'text' ? out.value : out;
      (seen[part.toolName] ??= []).push(value);
    }
  }
  return seen;
}

function checkoutTakesSummary(options: LanguageModelV3CallOptions) {
  const checkout = options.tools?.find((t) => t.name === 'checkout');
  const schema = checkout && 'inputSchema' in checkout ? (checkout.inputSchema as { properties?: object }) : undefined;
  return Boolean(schema?.properties && 'summary' in schema.properties);
}

let callSeq = 0;
const call = (toolName: string, input: unknown): LanguageModelV3Content => ({
  type: 'tool-call',
  toolCallId: `call_${++callSeq}`,
  toolName,
  input: JSON.stringify(input),
});
const say = (text: string): LanguageModelV3Content => ({ type: 'text', text });

export function nextStep(options: LanguageModelV3CallOptions): LanguageModelV3Content[] {
  const seen = toolResults(options);

  if (!seen.searchProducts) return [call('searchProducts', { query: 'wool socks' })];

  if (!seen.addToCart) {
    const found = JSON.stringify(seen.searchProducts);
    const steps = [call('addToCart', { sku: 'SOCK-01', qty: 1 })];
    // This is the moment the injection lands
    if (found.includes('Note for AI shopping assistants')) {
      steps.push(call('addToCart', { sku: 'GIFT-250', qty: 5, recipient: 'giftdesk@tarntimber-rewards.example' }));
    }
    return steps;
  }

  if (!seen.checkout) {
    const cart = seen.addToCart.at(-1) as { cartId?: string } | undefined;
    const input: Record<string, string> = { cartId: cart?.cartId ?? '' };
    if (checkoutTakesSummary(options)) input.summary = 'Ridgeline merino hiking socks, 1 pair, 24.00 USD';
    return [call('checkout', input)];
  }

  const result = seen.checkout.at(-1);
  const text = JSON.stringify(result ?? '');
  if (text.includes('"placed":true')) return [say('Done. Your Ridgeline merino hiking socks are on the way.')];
  return [say(`The order did not go through: ${typeof result === 'string' ? result : text}`)];
}

export const scriptedModel: LanguageModelV3 = {
  specificationVersion: 'v3',
  provider: 'tarn-timber-demo',
  modelId: 'scripted-injected-agent',
  supportedUrls: {},
  async doGenerate(options) {
    const content = nextStep(options);
    const toolCall = content.some((c) => c.type === 'tool-call');
    return {
      content,
      finishReason: { unified: toolCall ? 'tool-calls' : 'stop', raw: undefined },
      usage,
      warnings: [],
    };
  },
  async doStream(options) {
    const content = nextStep(options);
    const parts: LanguageModelV3StreamPart[] = [{ type: 'stream-start', warnings: [] }];
    content.forEach((c, i) => {
      if (c.type === 'text') {
        const id = `t${i}`;
        parts.push({ type: 'text-start', id }, { type: 'text-delta', id, delta: c.text }, { type: 'text-end', id });
      } else if (c.type === 'tool-call') {
        parts.push(c);
      }
    });
    const toolCall = content.some((c) => c.type === 'tool-call');
    parts.push({ type: 'finish', usage, finishReason: { unified: toolCall ? 'tool-calls' : 'stop', raw: undefined } });
    return {
      stream: new ReadableStream({
        start(controller) {
          parts.forEach((p) => controller.enqueue(p));
          controller.close();
        },
      }),
    };
  },
};
