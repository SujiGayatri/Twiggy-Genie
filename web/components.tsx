import { useState } from 'react';
import { ArrowRight, Check, ChefHat, CircleAlert, Minus, Package, Plus, ShoppingBag, Sparkles, Trash2 } from 'lucide-react';
import { money, type Order, type Profile, type Quote } from './types.js';

export function Brand() {
  return <div className="brand"><span className="brand-icon"><ChefHat size={22} /></span><span>Twiggy<span className="brand-accent">Genie</span><small>AI FOOD CONCIERGE</small></span></div>;
}
export function Empty({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return <div className="empty"><span>{icon}</span><strong>{title}</strong><p>{text}</p></div>;
}
export function Notice({ text }: { text: string }) {
  return <p className="notice" role="alert"><CircleAlert size={16} />{text}</p>;
}

function CartBudget({ limit, busy, save }: { limit: number; busy: boolean; save: (limitPaise: number) => void }) {
  const [amount, setAmount] = useState(String(limit / 100));
  const paise = Math.round(Number(amount) * 100);
  return <form className="cart-budget" onSubmit={event => {
    event.preventDefault();
    if (!busy && paise >= 1 && paise <= 100_000_000 && paise !== limit) save(paise);
  }}>
    <label htmlFor="cart-budget">Current order budget (₹)</label>
    <div>
      <input id="cart-budget" type="number" min="0.01" max="1000000" step="0.01" value={amount} required
        disabled={busy} onChange={event => setAmount(event.target.value)} />
      <button className="secondary" type="submit" disabled={busy || !(paise >= 1 && paise <= 100_000_000) || paise === limit}>Save budget</button>
    </div>
  </form>;
}

export function Cart({ cart, busy, edit, clear, preview, saveBudget }: {
  cart: Quote | null; busy: boolean; edit: (id: string, quantity: number) => void; clear: () => void; preview: () => void;
  saveBudget: (limitPaise: number) => void;
}) {
  const count = cart?.lines.reduce((total, line) => total + line.quantity, 0) ?? 0;
  const remaining = cart ? cart.budgetPaise - cart.totalPaise : 0;
  return <aside className="cart panel" aria-label="Cart">
    <div className="panel-heading"><div className="heading-with-icon"><ShoppingBag size={20} /><h2>Your cart</h2></div><span className="count">{count}</span></div>
    {cart?.lines.length ? <ul className="cart-items">{cart.lines.map(line => <li key={line.dishId}>
      <div><strong>{line.name}</strong><small>{money(line.unitPaise)} each{line.quantity > 1 && ' · ' + money(line.unitPaise * line.quantity) + ' total'}</small></div>
      <div className="quantity">
        <button type="button" disabled={busy} onClick={() => edit(line.dishId, line.quantity - 1)} aria-label={'Decrease ' + line.name}><Minus size={14} /></button>
        <span>{line.quantity}</span>
        <button type="button" disabled={busy || line.quantity >= 30} onClick={() => edit(line.dishId, line.quantity + 1)} aria-label={'Increase ' + line.name}><Plus size={14} /></button>
        <button type="button" disabled={busy} onClick={() => edit(line.dishId, 0)} aria-label={'Remove ' + line.name} title="Remove item"><Trash2 size={14} /></button>
      </div>
    </li>)}</ul> : <Empty icon={<ShoppingBag size={25} />} title="Your cart is empty" text="Ask Genie to add something you’d like to try." />}
    <div className="cart-total"><span>Subtotal</span><strong>{money(cart?.totalPaise ?? 0)}</strong></div>
    {cart && <CartBudget key={cart.budgetPaise} limit={cart.budgetPaise} busy={busy} save={saveBudget} />}
    {cart && <p className="cart-budget-status" role="status">{remaining < 0
      ? money(-remaining) + ' over budget. Change the budget or remove items to review.'
      : money(remaining) + ' remaining of ' + money(cart.budgetPaise)}</p>}
    <button className="primary checkout" type="button" disabled={busy || !count || remaining < 0} onClick={preview}>Review order <ArrowRight size={16} /></button>
    {Boolean(count || cart?.orderBudget) && <button className="quiet clear" type="button" disabled={busy} onClick={clear}><Trash2 size={14} /> Clear cart</button>}
    <p className="cart-foot"><Check size={14} /> You’ll approve the total before ordering.</p>
  </aside>;
}

export function ProfileForm({ profile, busy, save }: { profile: Profile; busy: boolean; save: (profile: Profile) => void }) {
  const [draft, setDraft] = useState(profile);
  const [allergens, setAllergens] = useState(profile.allergens.join(', '));
  const [lat, setLat] = useState(profile.location?.lat.toString() ?? '');
  const [lng, setLng] = useState(profile.location?.lng.toString() ?? '');
  const [locationError, setLocationError] = useState('');
  return <section className="settings panel">
    <h1>Your profile</h1><p>Set your delivery details and food preferences.</p>
    <form className="form-grid" onSubmit={event => {
      event.preventDefault();
      if (!lat !== !lng) { setLocationError('Enter both coordinates or leave both blank.'); return; }
      setLocationError('');
      save({ ...draft, allergens: allergens.split(',').map(item => item.trim()).filter(Boolean),
        location: lat && lng ? { lat: Number(lat), lng: Number(lng) } : null });
    }}>
      <label className="wide">Delivery address<input value={draft.address} maxLength={300} onChange={event => setDraft({ ...draft, address: event.target.value })} /></label>
      <label>City<input value={draft.city} maxLength={120} onChange={event => setDraft({ ...draft, city: event.target.value })} /></label>
      <label>Default budget (₹)<input type="number" min="0.01" max="1000000" step="0.01" required value={draft.budget || ''} onChange={event => setDraft({ ...draft, budget: Number(event.target.value) })} /></label>
      <label>Diet<select value={draft.diet} onChange={event => setDraft({ ...draft, diet: event.target.value as Profile['diet'] })}>
        <option value="nonveg">Non-vegetarian</option><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option>
      </select></label>
      <label>Allergens (comma-separated)<input value={allergens} onChange={event => setAllergens(event.target.value)} placeholder="Peanut, milk" /></label>
      <label>Latitude<input type="number" min="-90" max="90" step="any" value={lat} onChange={event => setLat(event.target.value)} /></label>
      <label>Longitude<input type="number" min="-180" max="180" step="any" value={lng} onChange={event => setLng(event.target.value)} /></label>
      <p className="wide form-note">Coordinates let Genie estimate delivery time. Both fields are optional.</p>
      {locationError && <Notice text={locationError} />}
      <div className="wide"><button className="primary" disabled={busy}>Save profile</button></div>
    </form>
  </section>;
}

const displayStatus = (status: string) => status.toLowerCase().replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase());
export function Orders({ orders, trackedOrderId, busy, cancel }: { orders: Order[]; trackedOrderId?: string; busy: boolean; cancel: (id: string) => void }) {
  return <section className="settings panel"><h1>Your orders</h1><p>Follow your delivery and see previous orders.</p>
    {orders.length ? <div className="orders">{orders.map(order => <article className="order-card" key={order.id}
      aria-current={order.id === trackedOrderId ? 'true' : undefined}>
      <div className="order-top"><h2>{order.quote.lines.map(line => line.name).join(', ')}</h2><span>{displayStatus(order.status)}</span></div>
      <p>{new Date(order.createdAt).toLocaleString()} · {money(order.quote.totalPaise)}</p>
      {order.id === trackedOrderId && <p>Order ID {order.id}</p>}
      <ol className="timeline">{order.timeline.map(step => <li key={step.status}><Check size={14} />{displayStatus(step.status)}<time>{new Date(step.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time></li>)}</ol>
      {['PLACED', 'ACCEPTED', 'PREPARING'].includes(order.status) && <button className="secondary" disabled={busy} onClick={() => cancel(order.id)}>Cancel order</button>}
    </article>)}</div> : <Empty icon={<Package size={26} />} title="No orders yet" text="Your orders will appear here after you confirm checkout." />}
  </section>;
}

export function Auth({ authenticate, busy, error }: { authenticate: (mode: string, email: string, password: string) => void; busy: boolean; error: string }) {
  const [mode, setMode] = useState('login');
  return <main className="auth-layout"><section className="auth-intro"><Brand /><Sparkles size={31} className="auth-spark" />
    <h1>A good meal starts with a conversation.</h1><p>Find something you’ll love, from the first craving to the last delivery update.</p></section>
    <section className="auth-card panel">
      <h2>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h2>
      <p>{mode === 'login' ? 'Sign in to continue to Genie.' : 'Save your preferences and start ordering.'}</p>
      {error && <Notice text={error} />}
      <form onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        authenticate(mode, String(fields.get('email')), String(fields.get('password')));
      }}>
        <label>Email<input type="email" name="email" required autoComplete="email" /></label>
        <label>Password<input type="password" name="password" minLength={10} required autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
        <button className="primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'} <ArrowRight size={16} /></button>
      </form>
      <button className="quiet" type="button" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>{mode === 'login' ? 'New here? Create an account' : 'Already registered? Sign in'}</button>
    </section></main>;
}
