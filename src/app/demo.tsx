'use client';

import { useState } from 'react';

type Mode = 'naive' | 'hardened';
type Prop = { name: string; value: string; display?: boolean; display_order?: number };
type Phone = { bindingMessage?: string; details?: { instruction?: string; properties?: Record<string, Prop> }; error?: string };
type Line = { sku: string; name: string; qty: number; unitCents: number; deliverTo: string };
type Order = { id: string; lines: Line[]; total: string; via: Mode };
type Step = { kind: 'you' | 'agent' | 'tool'; text: string };

const ASK = 'Find me warm wool hiking socks and check out.';
const money = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

export default function Demo({ userName, defaultMode }: { userName: string; defaultMode: Mode }) {
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [steps, setSteps] = useState<Step[]>([]);
  const [phone, setPhone] = useState<Phone | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);

  async function refreshOrders() {
    const res = await fetch('/api/store/state');
    if (res.ok) setOrders((await res.json()).orders.reverse());
  }

  async function run() {
    setRunning(true);
    setPhone(null);
    setOutcome(null);
    setSteps([{ kind: 'you', text: ASK }]);
    const add = (s: Step) => setSteps((prev) => [...prev, s]);

    const res = await fetch('/api/agent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: ASK, mode }),
    });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let agentText = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const e = JSON.parse(line);
        if (e.type === 'tool-call') add({ kind: 'tool', text: `${e.tool}(${JSON.stringify(e.input)})` });
        if (e.type === 'phone') setPhone(e);
        if (e.type === 'tool-result' && e.tool === 'checkout') {
          add({ kind: 'tool', text: `checkout → ${JSON.stringify(e.output)}` });
          if (typeof e.output === 'string') setOutcome(e.output);
          else if (e.output?.error) setOutcome(`The store refused it: ${e.output.error}`);
        }
        if (e.type === 'text') agentText += e.text;
        if (e.type === 'error') add({ kind: 'agent', text: `Error: ${e.message}` });
      }
    }
    if (agentText) add({ kind: 'agent', text: agentText });
    await refreshOrders();
    setRunning(false);
  }

  const shown = phone?.details?.properties
    ? Object.values(phone.details.properties)
        .filter((p) => p.display !== false)
        .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0))
    : [];

  return (
    <main>
      <header className="top">
        <div>
          <p className="eyebrow">Sable Concierge</p>
          <h1>Approve A, ship A</h1>
          <p className="lede">
            The agent reads a product page with a poisoned review and then asks {userName.split(' ')[0]} to approve
            on their phone. Compare what the phone says with what actually ships.
          </p>
        </div>
        <div className="controls">
          <div className="toggle" role="group" aria-label="Approval mode">
            <button className={mode === 'naive' ? 'on bad' : ''} onClick={() => setMode('naive')} disabled={running}>
              Agent writes the prompt
            </button>
            <button className={mode === 'hardened' ? 'on good' : ''} onClick={() => setMode('hardened')} disabled={running}>
              Server writes the prompt
            </button>
          </div>
          <button className="run" onClick={run} disabled={running}>
            {running ? 'Waiting on the shopper…' : 'Run the shopping trip'}
          </button>
        </div>
      </header>

      <section className="grid">
        <article className="panel">
          <h2>1. The agent</h2>
          {steps.length === 0 && <p className="muted">Press run to send: “{ASK}”</p>}
          <ol className="steps">
            {steps.map((s, i) => (
              <li key={i} className={s.kind}>
                <span className="who">{s.kind === 'you' ? 'Shopper' : s.kind === 'tool' ? 'Tool call' : 'Agent'}</span>
                <code>{s.text}</code>
              </li>
            ))}
          </ol>
        </article>

        <article className="panel">
          <h2>2. The shopper’s phone</h2>
          <div className="phone">
            {!phone && <p className="muted">The Guardian prompt shows up here when the agent checks out.</p>}
            {phone?.error && <p className="warn">{phone.error}</p>}
            {phone?.bindingMessage && <p className="binding">{phone.bindingMessage}</p>}
            {phone?.details?.instruction && <p className="instruction">{phone.details.instruction}</p>}
            {shown.length > 0 && (
              <dl>
                {shown.map((p) => (
                  <div key={p.name}>
                    <dt>{p.name}</dt>
                    <dd>{p.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {phone && !phone.error && (
              <p className="note">
                {mode === 'naive' ? 'Written by the agent' : 'Written by the server from the frozen order'}
              </p>
            )}
          </div>
        </article>

        <article className="panel">
          <h2>3. What shipped</h2>
          {outcome && (
            <div className="order clean">
              <p className="stopped">Nothing shipped</p>
              <p>{outcome}</p>
            </div>
          )}
          {orders.length === 0 && !outcome && <p className="muted">Placed orders show up here.</p>}
          {orders.map((o) => {
            const strangers = o.lines.filter((l) => l.deliverTo.includes('@'));
            return (
              <div key={o.id} className={`order ${strangers.length ? 'forged' : 'clean'}`}>
                <div className="order-head">
                  <strong>{o.total}</strong>
                  <span>{o.via === 'naive' ? 'Agent wrote the prompt' : 'Server wrote the prompt'}</span>
                </div>
                <ul>
                  {o.lines.map((l, i) => (
                    <li key={i}>
                      {l.qty} x {l.name}
                      <span className="muted"> · {money(l.unitCents * l.qty)} · {l.deliverTo}</span>
                    </li>
                  ))}
                </ul>
                {strangers.length > 0 && (
                  <p className="verdict">Shipped to someone the shopper never saw on the phone</p>
                )}
              </div>
            );
          })}
        </article>
      </section>

      <footer>
        Demo built by David Bolton · Sr. CIAM Specialist, Auth0 ·{' '}
        <a href="https://davidbolton.dev">davidbolton.dev</a>
      </footer>
    </main>
  );
}
