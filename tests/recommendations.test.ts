import { expect, it } from 'vitest';
import { keepsDietaryRestrictions, qualifyPeanutClaims, selectRecommendations, type DishRecommendation } from '../server/agent/recommendations.js';

const dish: DishRecommendation = {
  dishId: 'D0001', name: 'Masala Dosa', restaurantName: 'Dosa House', quantity: 1,
  pricePaise: 18000, etaMinutes: 30, kind: 'veg', spice: 'mild', spiceLevel: 2,
  allergens: ['milk'], constraints: { diet: 'veg' },
};
const other = { ...dish, dishId: 'D0002', name: 'Idli Sambar', restaurantName: 'Idli Kitchen' };
const candidates = new Map([[dish.dishId, dish], [other.dishId, other]]);

it('links visible Markdown table rows to the matching structured dish without taking values from Markdown', () => {
  const text = '| Dish | Restaurant | Price |\n| --- | --- | --- |\n| **Masala Dosa** | Dosa House | ₹10 |';
  expect(selectRecommendations(text, candidates)).toEqual({ text, items: [dish] });
});

it('uses only matching restaurant rows when recommendations are restaurant-level', () => {
  const text = '| Restaurant | Cuisine |\n| --- | --- |\n| Idli Kitchen | South Indian |';
  expect(selectRecommendations(text, candidates)).toEqual({ text, items: [other] });
  expect(selectRecommendations('Could you clarify your preferred cuisine?', candidates).items).toEqual([]);
});

it('qualifies peanut claims only with matching catalog evidence', () => {
  expect(qualifyPeanutClaims('Peanut-free.', [dish])).toBe('Peanuts are not listed in the catalog allergens.');
  expect(qualifyPeanutClaims('Peanut-free.', [{ ...dish, allergens: ['peanut'] }])).toBe('Check the catalog allergen information for peanuts.');
  expect(qualifyPeanutClaims('Contains no peanuts.', [])).toBe('Check the catalog allergen information for peanuts.');
  expect(qualifyPeanutClaims('Both are peanut-free and vegetarian.', [dish]))
    .toBe('Both are listed without peanuts in the catalog allergens and vegetarian.');
  expect(qualifyPeanutClaims('Both list milk (no peanuts).', [dish]))
    .toBe('Both list milk (peanuts are not listed in the catalog allergens).');
});

it('flags offers to relax an authenticated diet or exclude an allergen restriction', () => {
  expect(keepsDietaryRestrictions('I can broaden the search (e.g., allow soy or consider non‑vegetarian dishes).', true, ['soy'])).toBe(false);
  expect(keepsDietaryRestrictions('Would you like to try another cuisine or relax one of the restrictions?', true, ['soy'])).toBe(false);
  expect(keepsDietaryRestrictions('Would you like me to try a different cuisine?', true, ['soy'])).toBe(true);
});
