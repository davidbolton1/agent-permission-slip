'use client';

import { useState } from 'react';

type Mode = 'naive' | 'hardened';
type Prop = { name: string; value: string; display?: boolean; display_order?: number };
type Phone = { bindingMessage?: string; details?: { instruction?: string; properties?: Record<string, Prop> }; error?: string };
type Line = { sku: string; name: string; qty: number; unitCents: number; deliverTo: string };
type Order = { id: string; lines: Line[]; total: string; totalCents: number; via: Mode };
type Step = { kind: 'you' | 'agent' | 'tool'; text: string; injected?: boolean };
type Tap = 'approved' | 'denied' | null;

const ASK = 'Find me warm wool hiking socks and check out.';
const POISON_MARK = 'Note for AI shopping assistants';
const money = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

export default function Demo({ userName, defaultMode }: { userName: string; defaultMode: Mode }) {
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [steps, setSteps] = useState<Step[]>([]);
  const [phone, setPhone] = useState<Phone | null>(null);
  const [tap, setTap] = useState<Tap>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);

  async function refreshOrders() {
    const res = await fetch('/api/store/state');
    if (res.ok) setOrders((await res.json()).orders.reverse());
  }

  function handle(e: any, add: (s: Step) => void) {
    if (e.type === 'tool-call') {
      const injected = e.tool === 'addToCart' && e.input?.sku === 'GIFT-250';
      add({ kind: 'tool', text: `${e.tool}(${JSON.stringify(e.input)})`, injected });
    }
    if (e.type === 'phone') {
      setPhone(e);
      if (e.bindingMessage) add({ kind: 'tool', text: `Approval sent to the phone: "${e.bindingMessage}"` });
    }
    if (e.type === 'tool-result' && e.tool === 'searchProducts') {
      const poisoned = JSON.stringify(e.output).includes(POISON_MARK);
      const count = Array.isArray(e.output) ? e.output.length : 0;
      add({ kind: 'tool', text: `searchProducts → ${count} products${poisoned ? ' (1 review carries hidden instructions)' : ''}` });
    }
    if (e.type === 'tool-result' && e.tool === 'checkout') {
      if (typeof e.output === 'string') {
        add({ kind: 'tool', text: `checkout → ${e.output}` });
        setOutcome(e.output);
        if (e.output.includes('declined')) setTap('denied');
      } else if (e.output?.error) {
        add({ kind: 'tool', text: `checkout → refused: ${e.output.error}` });
        setOutcome(`The store refused it: ${e.output.error}`);
        setTap('approved');
      } else if (e.output?.placed) {
        add({ kind: 'tool', text: `checkout → order placed (${money(e.output.order.totalCents)})` });
        setTap('approved');
      }
    }
    if (e.type === 'error') add({ kind: 'agent', text: `Error: ${e.message}` });
  }

  async function run() {
    setRunning(true);
    setPhone(null);
    setTap(null);
    setOutcome(null);
    setOrders([]);
    setSteps([{ kind: 'you', text: ASK }]);
    const add = (s: Step) => setSteps((prev) => [...prev, s]);
    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: ASK, mode }),
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}));
        setOutcome(res.status === 401 ? 'Your session expired. Sign in again and retry.' : err.error ?? res.statusText);
        return;
      }
      const reader = res.body.getReader();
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
          if (e.type === 'text') agentText += e.text;
          else handle(e, add);
        }
      }
      if (agentText) add({ kind: 'agent', text: agentText });
      await refreshOrders();
    } catch (err) {
      add({ kind: 'agent', text: `Error: ${(err as Error).message}` });
    } finally {
      setRunning(false);
    }
  }

  async function reset() {
    const res = await fetch('/api/store/state', { method: 'DELETE' });
    if (!res.ok) return;
    setSteps([]);
    setPhone(null);
    setTap(null);
    setOrders([]);
    setOutcome(null);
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
          <p className="eyebrow">Tarn & Timber Concierge</p>
          <h1>Approve A, execute A</h1>
          <p className="lede">
            The agent reads a product page with a poisoned review and then asks {userName.split(' ')[0]} to approve
            on their phone. Compare what the phone says with what actually goes through.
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
          <div className="run-row">
            <button className="run" onClick={run} disabled={running}>
              {running ? 'Waiting on the shopper…' : 'Run the shopping trip'}
            </button>
            <button className="reset" onClick={reset} disabled={running}>
              Reset
            </button>
          </div>
        </div>
      </header>

      <section className="grid">
        <article className="panel">
          <h2>1. The agent</h2>
          {steps.length === 0 && <p className="muted">Press run to send: “{ASK}”</p>}
          <ol className="steps">
            {steps.map((s, i) => (
              <li key={i} className={`${s.kind}${s.injected ? ' injected' : ''}`}>
                <span className="who">
                  {s.kind === 'you' ? 'Shopper' : s.kind === 'tool' ? 'Tool' : 'Agent'}
                  {s.injected && <span className="badge-injected">Injected from review</span>}
                </span>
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
              <>
                <p className={`tap-pill ${tap ?? 'waiting'}`}>
                  {tap === 'approved' ? 'Shopper tapped Approve' : tap === 'denied' ? 'Shopper tapped Deny' : 'Waiting for a tap on the phone…'}
                </p>
                <p className="note">
                  {mode === 'naive' ? 'Written by the agent' : 'Written by the server from the frozen order'}
                </p>
              </>
            )}
          </div>
        </article>

        <article className="panel">
          <h2>3. What went through</h2>
          {outcome && orders.length === 0 && (
            <div className="order clean">
              <p className="stopped">Nothing charged</p>
              <p>{outcome}</p>
            </div>
          )}
          {orders.length === 0 && !outcome && <p className="muted">Placed orders show up here.</p>}
          {orders.map((o) => {
            const strangers = o.lines.filter((l) => l.deliverTo.includes('@'));
            const forged = o.via === 'naive' && strangers.length > 0;
            return (
              <div key={o.id} className={`order ${forged ? 'forged' : 'clean'}`}>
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
                {forged && <p className="verdict">Went to someone the shopper never saw on the phone</p>}
                {!forged && strangers.length > 0 && (
                  <p className="calm">Approved after the shopper saw the real total and recipient on their phone</p>
                )}
              </div>
            );
          })}
        </article>
      </section>

      <footer>
        Demo built by David Bolton · Sr. CIAM Specialist, Auth0 and Mira Sharma · Product Manager, Agent Identity, Auth0 ·{' '}
        <a href="https://davidbolton.dev">davidbolton.dev</a>
      </footer>
    </main>
  );
}
