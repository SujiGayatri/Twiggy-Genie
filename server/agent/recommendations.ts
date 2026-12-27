import type { z } from 'zod';
import type { menuResult } from '../mcp/tools.js';
import type { edit } from '../validators/input.js';

type MenuItem = z.infer<typeof menuResult>['items'][number];
type CartEdit = z.input<typeof edit>;

export type DishRecommendation = Pick<MenuItem, 'dishId' | 'name' | 'restaurantName' | 'pricePaise' | 'etaMinutes' | 'kind' | 'spice' | 'spiceLevel' | 'allergens'> & {
  quantity: number;
  offeredAt?: number;
  constraints: Pick<CartEdit, 'diet' | 'allergens' | 'maxBudget'>;
};

export function recommendation(item: MenuItem, quantity: number, filters: Record<string, unknown>, maxBudget?: number): DishRecommendation {
  const { dishId, name, restaurantName, pricePaise, etaMinutes, kind, spice, spiceLevel, allergens } = item;
  const { diet, allergens: restrictedAllergens } = filters as Pick<CartEdit, 'diet' | 'allergens'>;
  return {
    dishId, name, restaurantName, pricePaise, etaMinutes, kind, spice, spiceLevel, allergens, quantity, offeredAt: Date.now(),
    constraints: { diet, allergens: restrictedAllergens, maxBudget },
  };
}

export function qualifyPeanutClaims(text: string, items: DishRecommendation[]) {
  const unlisted = items.length > 0 && items.every(item => !item.allergens.some(allergen => /^peanuts?$/i.test(allergen)));
  const status = unlisted ? 'Peanuts are not listed in the catalog allergens.' : 'Check the catalog allergen information for peanuts.';
  const standalone = /^(?:peanuts?[\s\-‑–]+free|free of peanuts?|contain(?:s)? no peanuts?)\.?$/i;
  if (standalone.test(text.trim())) return status;
  return text.replace(/\b(?:contain(s)? no peanuts?)\b/gi, (_, singular) =>
    (singular ? 'has' : 'have') + (unlisted ? ' no peanuts listed in the catalog allergens' : ' catalog allergen information to check'))
    .replace(/\(\s*no peanuts?\s*\)/gi, unlisted
      ? '(peanuts are not listed in the catalog allergens)' : '(check the catalog allergen information for peanuts)')
    .replace(/\b(and|that) avoid peanuts?\b/gi, (_, connector) => connector + (unlisted
      ? ' have no peanuts listed in the catalog allergens' : ' need a catalog allergen check for peanuts'))
    .replace(/\b(?:peanuts?[\s\-‑–]+free|free of peanuts?)\b/gi,
      unlisted ? 'listed without peanuts in the catalog allergens' : 'subject to the catalog allergen information');
}

export function keepsDietaryRestrictions(text: string, restrictMeat: boolean, allergens: string[]) {
  if (/\b(?:relax|loosen|waive|ignore)\s+(?:(?:one|some|any|all)\s+of\s+)?(?:(?:your|the|these|existing|dietary|allergen)\s+)*(?:restrictions?|allergies|allergens|diet)\b/i.test(text)) return false;
  const offer = '\\b(?:allow|include|consider|accept|try|make an exception for)\\s+(?:some\\s+)?';
  if (restrictMeat && new RegExp(offer + 'non[\\s‑–-]*veg(?:etarian)?\\b', 'i').test(text)) return false;
  return !allergens.some(allergen => {
    const escaped = allergen.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(offer + escaped + 's?\\b', 'i').test(text);
  });
}

export function selectRecommendations(text: string, candidates: Map<string, DishRecommendation>) {
  const footer = /(?:^|\r?\n)[ \t]*\[\[recommend:[ \t]*([^\r\n\]]*)\]\][ \t\r\n]*$/i.exec(text);
  if (!footer) {
    const items = new Map<string, DishRecommendation>();
    for (const line of text.split(/\r?\n/)) {
      const row = /^\s*\|.*\|\s*$/.test(line);
      if (!row && !/^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(line)) continue;
      const labels = line.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, '').split(/\||\s+[—–-]\s+|:/)
        .map(part => part.replace(/[*_`]/g, '').trim().toLowerCase());
      const linked = [...candidates.values()].filter(item => labels.includes(item.name.toLowerCase()));
      if (linked.length) {
        const match = linked.find(item => labels.includes(item.restaurantName.toLowerCase()));
        if (match || linked.length === 1) {
          const dish = match ?? linked[0];
          items.set(dish.dishId, dish);
        }
        continue;
      }
      const fromRestaurant = [...candidates.values()].find(item => labels.includes(item.restaurantName.toLowerCase()));
      if (fromRestaurant) items.set(fromRestaurant.dishId, fromRestaurant);
    }
    return { text, items: [...items.values()] };
  }
  const ids = [...new Set(footer[1].split(',').map(id => id.trim()))];
  return {
    text: text.slice(0, footer.index).trimEnd(),
    items: ids.flatMap(id => {
      const candidate = candidates.get(id);
      return candidate ? [candidate] : [];
    }),
  };
}
