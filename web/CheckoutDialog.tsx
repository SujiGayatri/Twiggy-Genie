import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Clock3, MapPin, ShoppingBag } from 'lucide-react';
import { Notice } from './components.js';
import { money, type Order, type Preview } from './types.js';

const diets = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-vegetarian allowed' };

function Review({ preview, busy, placing, confirm, refresh, back }: {
  preview: Preview;
  busy: boolean;
  placing: boolean;
  confirm: (additional: boolean) => void;
  refresh: () => void;
  back: () => void;
}) {
  const [additional, setAdditional] = useState(false);
  const [expired, setExpired] = useState(() => preview.expiresAt <= Date.now());
  useEffect(() => {
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, preview.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [preview.expiresAt]);
  const { quote, delivery, validation } = preview;
  return <>
    <ul className="checkout-lines">{quote.lines.map(line => <li key={line.dishId}>
      <span>{line.quantity} × {line.name}</span><strong>{money(line.unitPaise * line.quantity)}</strong>
    </li>)}</ul>
    <dl className="checkout-delivery">
      <div><dt><MapPin size={15} aria-hidden="true" /> Delivery address</dt>
        <dd>{[delivery.address, delivery.city].filter(Boolean).join(', ') || 'No address saved'}</dd></div>
      <div><dt><Clock3 size={15} aria-hidden="true" /> Estimated delivery</dt>
        <dd>{delivery.etaMinutes === null ? 'Unavailable without a delivery location' : delivery.etaMinutes + ' min'}</dd></div>
    </dl>
    <div className="checkout-checks">
      <h3>Cart checks</h3>
      <p>{validation.diets.map(diet => diets[diet]).join(', ')} · verified</p>
      <p>{validation.allergens.length ? 'Allergen exclusions checked: ' + validation.allergens.join(', ') : 'Allergen information verified; no exclusions set.'}</p>
      <p>Within your {money(quote.budgetPaise)} budget.</p>
    </div>
    <dl className="checkout-costs">
      <div><dt>Items subtotal</dt><dd>{money(quote.totalPaise)}</dd></div>
      <div><dt>Additional charges</dt><dd>{money(0)}</dd></div>
      <div className="checkout-final"><dt>Final total</dt><dd>{money(quote.totalPaise)}</dd></div>
    </dl>
    {quote.requiresAdditionalApproval && <label className="checkout-approval">
      <input type="checkbox" checked={additional} disabled={busy || expired} onChange={event => setAdditional(event.target.checked)} />
      I give additional approval for this order above ₹2,000.
    </label>}
    {expired && <Notice text="This preview expired. Review the cart again before placing the order." />}
    <div className="actions checkout-actions">
      {expired ? <button type="button" className="primary" disabled={busy} onClick={refresh}>Get a fresh preview</button> :
        <button type="button" className="primary" aria-busy={placing} disabled={busy || placing || (quote.requiresAdditionalApproval && !additional)}
          onClick={() => {
            if (preview.expiresAt <= Date.now()) setExpired(true);
            else confirm(additional);
          }}>{placing ? 'Placing order…' : 'Place order · ' + money(quote.totalPaise)}</button>}
      <button type="button" className="secondary" disabled={busy} onClick={back}>Back to cart</button>
    </div>
  </>;
}

export function CheckoutDialog({ preview, order, error, busy, placing, canReview, close, review, place, track }: {
  preview: Preview | null;
  order: Order | null;
  error: string;
  busy: boolean;
  placing: boolean;
  canReview: boolean;
  close: () => void;
  review: () => void;
  place: (additional: boolean) => void;
  track: (order: Order) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="checkout-dialog" aria-labelledby="checkout-title" onCancel={event => {
    event.preventDefault();
    if (!busy || order) close();
  }}>
    <header className="checkout-heading">
      <span aria-hidden="true">{order ? <Check size={21} /> : <ShoppingBag size={21} />}</span>
      <h2 id="checkout-title">{order ? 'Order placed' : 'Review your order'}</h2>
    </header>
    {order ? <>
      <p role="status">Your order was placed successfully.</p>
      <dl className="checkout-delivery order-receipt">
        <div><dt>Order ID</dt><dd>{order.id}</dd></div>
        <div><dt>Tracking status</dt><dd className="receipt-status">{order.status.toLowerCase().replaceAll('_', ' ')}</dd></div>
        <div><dt>Order total</dt><dd>{money(order.quote.totalPaise)}</dd></div>
      </dl>
      <div className="actions checkout-actions">
        <button type="button" className="primary" onClick={() => track(order)}>Track order <ArrowRight size={16} /></button>
        <button type="button" className="secondary" onClick={close}>Continue browsing</button>
      </div>
    </> : <>
      {error && <Notice text={error} />}
      {preview ? <Review key={preview.id} preview={preview} busy={busy} placing={placing} confirm={place} refresh={review} back={close} /> :
        <>
          {busy && !error && <p role="status">Preparing your order preview…</p>}
          <div className="actions checkout-actions">
            {!busy && canReview && <button type="button" className="primary" onClick={review}>Get a fresh preview</button>}
            <button type="button" className="secondary" disabled={busy} onClick={close}>Back to cart</button>
          </div>
        </>}
    </>}
  </dialog>;
}
