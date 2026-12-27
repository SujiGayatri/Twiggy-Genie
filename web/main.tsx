import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, ArrowUp, Clock3, Flame, Leaf, LogOut, MapPin, MessageCircle, Package, Plus, Settings, Sparkles, Wallet } from 'lucide-react';
import { api, chatStream } from './api.js';
import { Auth, Brand, Cart, Notice, Orders, ProfileForm } from './components.js';
import { CheckoutDialog } from './CheckoutDialog.js';
import { MarkdownMessage } from './MarkdownMessage.js';
import { DishRecommendationCard } from './DishRecommendationCard.js';
import { money, type DishRecommendation, type Message, type Order, type Preview, type Profile, type Quote, type Trace } from './types.js';
import './styles.css';

const prompts = [
  { icon: Flame, label: 'Something spicy', text: 'Find something spicy under ₹300.' },
  { icon: Leaf, label: 'Vegetarian options', text: 'Find vegetarian options.' },
  { icon: Clock3, label: 'Quick delivery', text: 'Find food arriving within 30 minutes.' },
  { icon: Wallet, label: 'Under ₹300', text: 'What can I order under ₹300?' },
];
const navigation = [
  { id: 'chat', label: 'Genie Chat', icon: MessageCircle },
  { id: 'orders', label: 'Orders', icon: Package },
  { id: 'profile', label: 'Profile', icon: Settings },
] as const;
type Page = (typeof navigation)[number]['id'];
type History = { id: string; messages: Message[] };
const parseError = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.';

function Workspace({ token, initialProfile, signout }: { token: string; initialProfile: Profile | null; signout: () => void }) {
  const storage = 'twiggy-chat:' + (JSON.parse(atob(token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/'))) as { sub: string }).sub;
  const [history, setHistory] = useState<History>(() => {
    try { return JSON.parse(sessionStorage.getItem(storage) ?? 'null') ?? { id: crypto.randomUUID(), messages: [] }; }
    catch { return { id: crypto.randomUUID(), messages: [] }; }
  });
  const [page, setPage] = useState<Page>(initialProfile && !initialProfile.city ? 'profile' : 'chat');
  const [profile, setProfile] = useState(initialProfile);
  const [cart, setCart] = useState<Quote | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [placing, setPlacing] = useState(false);
  const [completedOrder, setCompletedOrder] = useState<Order | null>(null);
  const [trackedOrderId, setTrackedOrderId] = useState<string>();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const active = useRef<AbortController | null>(null);

  const reloadCart = () => api<Quote>('/cart', token).then(setCart);
  const reloadOrders = () => api<Order[]>('/orders', token).then(setOrders);
  useEffect(() => {
    void Promise.all([api<Profile>('/profile', token).then(setProfile), reloadCart()]).catch(error => setError(parseError(error)));
    return () => active.current?.abort();
  }, [token]);
  useEffect(() => { sessionStorage.setItem(storage, JSON.stringify(history)); }, [history, storage]);
  useEffect(() => {
    if (page !== 'orders') return;
    const load = () => { if (!active.current) void reloadOrders().catch(error => setError(parseError(error))); };
    load();
    const timer = window.setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [page, token]);
  useEffect(() => {
    const last = history.messages.at(-1);
    if (!last || page !== 'chat') return;
    const cards = last.recommendations?.length ? document.getElementById('recommendations-' + last.id) : null;
    (cards ?? end.current)?.scrollIntoView({ block: cards ? 'start' : 'nearest' });
  }, [history.messages, page]);

  async function action(run: () => Promise<void>, showError = true) {
    if (busy) return 'Wait for the current action to finish.';
    setBusy(true);
    setError('');
    try { await run(); }
    catch (error) {
      const message = parseError(error);
      if (showError) setError(message);
      return message;
    }
    finally { setBusy(false); }
  }

  async function send(message: string, approval?: { confirmationId: string; approvedAbove2000: boolean }, checkoutRequest = false) {
    if (busy || !message.trim()) return;
    const controller = new AbortController();
    active.current = controller;
    const replyId = crypto.randomUUID();
    setPage('chat');
    setInput('');
    if (!approval) setPreview(null);
    setHistory(previous => ({ ...previous, messages: [...previous.messages,
      { id: crypto.randomUUID(), role: 'user', text: message, tools: [] },
      { id: replyId, role: 'assistant', text: '', tools: [] },
    ].slice(-100) as Message[] }));
    function updateReply(change: (item: Message) => Message) {
      setHistory(previous => ({ ...previous, messages: previous.messages.map(item => item.id === replyId ? change(item) : item) }));
    }
    const replyError = (message: string) => updateReply(item => ({ ...item, error: message,
      tools: item.tools.map(tool => tool.status === 'running' ? { ...tool, status: 'error' } : tool) }));
    function failCheckout(message: string) {
      setPreview(null);
      setCheckoutError(message);
    }
    let placed = false;
    const failure = await action(async () => {
      try {
        await chatStream(token, { conversationId: history.id, ...(approval ? { approval } : { message }) }, (event, value) => {
          if (event === 'delta') updateReply(item => ({ ...item, text: item.text + (value as { text: string }).text }));
          if (event === 'tool') {
            const trace = value as Trace;
            updateReply(item => {
              const tools = [...item.tools];
              const index = tools.findLastIndex(tool => tool.name === trace.name && tool.status === 'running');
              if (index >= 0 && trace.status !== 'running') tools[index] = trace;
              else tools.push(trace);
              return { ...item, tools };
            });
          }
          if (event === 'preview') {
            setPreview(value as Preview);
            setCheckoutError('');
            setCompletedOrder(null);
            if (checkoutRequest) setCheckoutOpen(true);
          }
          if (event === 'recommendations') {
            updateReply(item => ({ ...item, recommendations: (value as { items: DishRecommendation[] }).items }));
          }
          if (event === 'order') {
            const order = value as Order;
            placed = true;
            setPreview(null);
            setCart(null);
            setOrders(previous => [order, ...previous.filter(item => item.id !== order.id)]);
            setCompletedOrder(order);
            setCheckoutOpen(true);
          }
          if (event === 'checkout_error' && checkoutRequest) failCheckout((value as { message: string }).message);
          if (event === 'error') {
            const message = (value as { message: string }).message;
            replyError(message);
            if (checkoutRequest && !placed) failCheckout(message);
          }
          if (event === 'done') updateReply(item => item.text.trim() || item.recommendations?.length || item.error ? item :
            { ...item, error: 'Genie did not return a reply. Check your cart or Orders before sending the message again.' });
        }, controller.signal);
      } finally {
        active.current = null;
        const refresh = await Promise.allSettled([reloadCart(), reloadOrders()]);
        if (refresh.some(result => result.status === 'rejected')) setError('Could not refresh your cart or orders. Reload to check the latest state.');
      }
    }, false);
    if (failure) {
      replyError(failure);
      if (checkoutRequest && !placed) failCheckout(failure);
    }
  }

  function navigate(next: Page) { setError(''); setPage(next); }
  function addRecommendation(dish: DishRecommendation) {
    return action(async () => {
      const { diet, allergens } = dish.constraints;
      const updated = await api<Quote>('/cart', token, 'POST', {
        dishId: dish.dishId, operation: 'add', quantity: dish.quantity, diet, allergens,
      });
      setCart(updated);
      setPreview(null);
    }, false);
  }
  function cartPreview() {
    if (busy || !cart?.lines.length) return;
    setCompletedOrder(null);
    setCheckoutError('');
    setCheckoutOpen(true);
    void send('Preview my order.', undefined, true);
  }
  function closeCheckout() {
    setCheckoutOpen(false);
    setCheckoutError('');
    setCompletedOrder(null);
  }
  function placeFromPreview(approvedAbove2000: boolean) {
    if (!preview || busy) return;
    setPlacing(true);
    void send('Place order', { confirmationId: preview.id, approvedAbove2000 }, true).finally(() => setPlacing(false));
  }

  return <div className="app-shell">
    <aside className="sidebar">
      <button type="button" className="brand-button" onClick={() => navigate('chat')} aria-label="Twiggy Genie home"><Brand /></button>
      <button className="new-chat" type="button" disabled={busy} onClick={() => { void action(async () => {
        setCart(await api<Quote>('/cart/budget', token, 'DELETE'));
        setHistory({ id: crypto.randomUUID(), messages: [] }); setPreview(null); setInput(''); navigate('chat');
      }); }}><Plus size={18} /> New conversation</button>
      <nav aria-label="Main navigation">{navigation.map(({ id, label, icon: Icon }) =>
        <button key={id} type="button" className={page === id ? 'selected' : ''} aria-current={page === id ? 'page' : undefined} onClick={() => navigate(id)}><Icon size={18} /><span>{label}</span></button>)}</nav>
      <div className="sidebar-bottom"><button className="location" onClick={() => navigate('profile')}><MapPin size={18} /><span><small>DELIVERY LOCATION</small>{profile?.city || 'Set your city'}</span></button>
        <button className="signout quiet" onClick={signout}><LogOut size={16} /><span>Sign out</span></button></div>
    </aside>
    <main className="main-workspace">
      <header className="workspace-header"><div className="header-title"><span><Sparkles size={18} /></span><div><strong>{navigation.find(item => item.id === page)?.label}</strong><small>{page === 'chat' ? 'Your personal ordering assistant' : 'Twiggy Genie'}</small></div></div>
        <button className="header-city" onClick={() => navigate('profile')}><MapPin size={15} />{profile?.city || 'Set location'}</button></header>
      {error && <Notice text={error} />}
      <div className="workspace-grid">
        {page === 'chat' && <section className="panel chat-panel" aria-label="Genie chat">
          <div className="conversation">
            {!history.messages.length && <div className="welcome"><div className="welcome-icon"><Sparkles size={32} /></div>
              <h1>What are you <em>craving?</em></h1>
              <p>Tell me what sounds good. I’ll find options, build your cart and help you get it delivered.</p>
              <div className="prompts">{prompts.map(({ icon: Icon, label, text }) => <button key={label} disabled={busy} onClick={() => void send(text)}><Icon size={17} /><span>{label}</span><ArrowRight size={15} /></button>)}</div>
            </div>}
            {history.messages.length > 0 && <div className="messages" role="log" aria-label="Conversation history">{history.messages.map((item, index) =>
              <div key={item.id} className={'message ' + item.role}>
                {item.role === 'assistant' && <span className="avatar"><Sparkles size={17} /></span>}
                <div className="message-content">
                  {item.role === 'assistant' && <strong>Genie</strong>}
                  {item.tools.length > 0 && <details className="trace"><summary>Tool activity · {item.tools.length}</summary>
                    <ul>{item.tools.map((tool, i) => <li key={i}>{tool.label} <span>{tool.status}</span>{tool.status === 'error' && tool.data?.message && <small>{tool.data.message}</small>}</li>)}</ul>
                  </details>}
                  {!!item.recommendations?.length && <div id={'recommendations-' + item.id} className="dish-recommendations" aria-label="Dish recommendations">
                    {item.recommendations.map(dish => <DishRecommendationCard key={dish.dishId} dish={dish} disabled={busy}
                      add={() => addRecommendation(dish)} />)}
                  </div>}
                  {item.text && (item.role === 'assistant'
                    ? <MarkdownMessage text={item.text} recommendations={item.recommendations} /> : <p>{item.text}</p>)}
                  {item.error && <Notice text={item.error} />}
                  {item.role === 'assistant' && !item.text.trim() && !item.error && !item.recommendations?.length &&
                    <p>{busy && index === history.messages.length - 1 ? 'Genie is thinking…' : 'No reply was saved. Check your cart or Orders before retrying.'}</p>}
                </div>
              </div>)}</div>}
            {preview && !checkoutOpen && <section className="chat-preview-summary" aria-label="Payment preview ready">
              <strong>Order preview · {money(preview.quote.totalPaise)}</strong>
              <button type="button" className="primary" disabled={busy} onClick={() => setCheckoutOpen(true)}>Open checkout</button>
            </section>}
            <div ref={end} />
          </div>
          <form className="composer" onSubmit={event => { event.preventDefault(); void send(input); }}>
            <div className="composer-input"><textarea aria-label="Message Genie" placeholder="Ask Genie what’s for dinner…" value={input} maxLength={2500} rows={1} onChange={event => setInput(event.target.value)} onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(input); }
            }} /><button type="submit" className="primary send" aria-label="Send message" disabled={busy || !input.trim()}><ArrowUp size={21} /></button></div>
            <p><Sparkles size={12} /> Genie checks your diet, allergens and budget at checkout.</p>
          </form>
        </section>}
        {page === 'profile' && (profile ? <ProfileForm key={JSON.stringify(profile)} profile={profile} busy={busy} save={value => {
          void action(async () => { setProfile(await api<Profile>('/profile', token, 'PUT', value)); setPreview(null); navigate('chat'); });
        }} /> : <div className="panel settings" role="status">Loading your profile…</div>)}
        {page === 'orders' && <Orders orders={orders} trackedOrderId={trackedOrderId} busy={busy} cancel={id => { void action(async () => {
          await api('/orders/' + id + '/cancel', token, 'POST'); await reloadOrders();
        }); }} />}
        <Cart cart={cart} busy={busy} preview={cartPreview} saveBudget={limitPaise => { void action(async () => {
          setCart(await api<Quote>('/cart/budget', token, 'PUT', { limitPaise, conversationId: history.id }));
          setPreview(null);
        }); }} clear={() => { void action(async () => {
          setCart(await api<Quote>('/cart', token, 'DELETE')); setPreview(null);
        }); }} edit={(dishId, quantity) => { void action(async () => {
          setCart(await api<Quote>('/cart', token, 'POST', { dishId, ...(quantity ? { operation: 'set', quantity } : { operation: 'remove' }) }));
          setPreview(null);
        }); }} />
      </div>
    </main>
    {checkoutOpen && <CheckoutDialog preview={preview} order={completedOrder} error={checkoutError} busy={busy} placing={placing}
      canReview={Boolean(cart?.lines.length)} close={closeCheckout} review={cartPreview} place={placeFromPreview}
      track={order => { closeCheckout(); setTrackedOrderId(order.id); navigate('orders'); }} />}
  </div>;
}

function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem('twiggy-session') ?? '');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (token) return <Workspace token={token} initialProfile={profile} signout={() => {
    sessionStorage.removeItem('twiggy-session'); setToken(''); setProfile(null);
  }} />;
  return <Auth busy={busy} error={error} authenticate={async (mode, email, password) => {
    setBusy(true); setError('');
    try {
      const result = await api<{ token: string; profile: Profile }>('/' + mode, undefined, 'POST', { email, password });
      sessionStorage.setItem('twiggy-session', result.token); setProfile(result.profile); setToken(result.token);
    } catch (error) { setError(parseError(error)); }
    finally { setBusy(false); }
  }} />;
}
createRoot(document.getElementById('root')!).render(<App />);
