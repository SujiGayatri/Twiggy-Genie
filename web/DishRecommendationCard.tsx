import { useState } from 'react';
import { Clock3, Flame, Plus } from 'lucide-react';
import { money, type DishRecommendation } from './types.js';

const dietLabel: Record<string, string> = { veg: 'Vegetarian', egg: 'Contains egg', nonveg: 'Non-vegetarian' };

export function DishRecommendationCard({ dish, disabled, add }: {
  dish: DishRecommendation;
  disabled: boolean;
  add: () => Promise<string | undefined>;
}) {
  const [status, setStatus] = useState<{ text: string; error: boolean }>();
  const [adding, setAdding] = useState(false);

  async function addDish() {
    if (disabled || adding) return;
    setStatus(undefined);
    setAdding(true);
    try {
      const error = await add();
      setStatus(error ? { text: error, error: true } : { text: 'Added to cart.', error: false });
    } finally {
      setAdding(false);
    }
  }

  return <article className="dish-card">
    <div className="dish-card-header">
      <div>
        <h3>{dish.name}</h3>
        <div className="dish-restaurant">{dish.restaurantName}</div>
      </div>
      <strong className="dish-price">{money(dish.pricePaise * dish.quantity)}</strong>
    </div>
    <div className="dish-details">
      <span className={'dish-diet ' + (dish.kind === 'veg' ? 'vegetarian' : '')}>{dietLabel[dish.kind] ?? dish.kind}</span>
      <span>{dish.quantity} {dish.quantity === 1 ? 'serving' : 'servings'}</span>
      <span><Clock3 size={13} aria-hidden="true" />{dish.etaMinutes === null ? 'ETA unavailable' : dish.etaMinutes + ' min ETA'}</span>
      <span className="dish-spice"><Flame size={13} aria-hidden="true" />{dish.spice}{dish.spiceLevel !== null && ' · ' + dish.spiceLevel + '/5'}</span>
    </div>
    <div className="dish-allergens"><strong>Allergens</strong> · {dish.allergens.length ? dish.allergens.join(', ') : 'None listed'}</div>
    <button type="button" className="secondary dish-add" disabled={disabled || adding} aria-busy={adding} onClick={() => void addDish()}
      aria-label={(adding ? 'Adding ' : 'Add ') + dish.name + ' from ' + dish.restaurantName + ' to cart'}>
      {!adding && <Plus size={15} aria-hidden="true" />}{adding ? 'Adding to cart…' : 'Add to cart'}
    </button>
    {status && <div className={status.error ? 'dish-feedback dish-error' : 'dish-feedback'} role={status.error ? 'alert' : 'status'}>{status.text}</div>}
  </article>;
}
