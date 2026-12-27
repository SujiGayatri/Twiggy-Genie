import { paise } from '../services/catalog.js';

const counts = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const number = '(\\d{1,2}|' + counts.join('|') + ')';
const quantity = (value: string) => /^\d+$/.test(value) ? Number(value) : counts.indexOf(value) + 1;
const clean = (value: string) => value.toLowerCase().trim().replace(/[.!?]+$/, '').replace(/^please\s+/, '').replace(/\s+please$/, '');
const reference = /^(?:it|this|that|(?:(?:this|that|the|my) )?(?:dish|item|one)(?: (?:in|from) (?:my|the|our) (?:current )?cart)?|)$/i;
const quantityReference = /^(?:(?:the|my|current|cart) )?(?:quantity|count|number of servings)(?: of (.+))?$/i;
export type Target = { reference: string; count: number; operation: 'set' | 'add' | 'decrement' | 'double' | 'remove'; namedRequest?: boolean };
export const affirmative = /^(?:yes|yea+h+|yep|sure|okay|ok|go ahead|go for it)(?:[, ]+please)?[.!?]*$/i;
export const quantityAnswer = (text: string) => {
  const match = new RegExp('^' + number + '(?: servings?)?$').exec(clean(text));
  return match ? quantity(match[1]) : undefined;
};

export function cartIntent(message: string): Target | undefined {
  const text = clean(message);
  const set = new RegExp('^(?:make|set|change|keep|adjust) (.+?) (?:(?:to|at) )?' + number + '(?: (?:servings?|portions?))?$').exec(text);
  if (set) return { operation: 'set', reference: set[1], count: quantity(set[2]) };
  const extra = new RegExp('^add ' + number + ' more(?: (?:of )?(.+))?$').exec(text);
  if (extra) return { operation: 'add', reference: extra[2] ?? '', count: quantity(extra[1]) };
  const twice = /^double(?: (.+))?$/.exec(text);
  if (twice) return { operation: 'double', reference: twice[1] ?? '', count: 2 };
  const fewer = /^remove (?:one|1)(?: (?:of )?(.+))?$/.exec(text);
  if (fewer) return { operation: 'decrement', reference: fewer[1] ?? '', count: 1 };
  const remove = /^remove (.+)$/.exec(text);
  if (remove) return { operation: 'remove', reference: remove[1], count: 0 };
  const named = new RegExp('^(?:i (?:want|need|would like) |i[’\']d like |get me |order )?' + number + ' (.+)$').exec(text);
  if (named) return { operation: 'set', reference: named[2], count: quantity(named[1]), namedRequest: true };
}

export function targetQuantity(target: Target, current: number) {
  switch (target.operation) {
    case 'add': return current + target.count;
    case 'double': return current * 2;
    case 'decrement': return Math.max(0, current - target.count);
    case 'remove': return 0;
    case 'set': return target.count;
  }
}

const words = (value: string) => (value.toLowerCase().match(/[a-z0-9]+/g) ?? [])
  .filter(word => !['a', 'the', 'of', 'from', 'serving', 'servings', 'dish', 'item'].includes(word))
  .map(word => word.replace(/^(dosa|biryani|idli|samosa|thali)s$/, '$1'));

export function matchCartLines<T extends { dishId: string; restaurantId: string; name: string; unitPaise?: number }>(
  phrase: string, lines: T[], restaurants: Record<string, string>,
) {
  phrase = clean(phrase).replace(/^(?:i mean|i meant|go with|choose|use)\s+/, '');
  const price = /(?:^|\s+)(?:at\s+)?(?:₹\s*|inr\s*|rs\.?\s*)([\d,]+(?:\.\d{1,2})?)\b/.exec(phrase);
  if (price) {
    const amount = paise(Number(price[1].replaceAll(',', '')));
    lines = lines.filter(line => line.unitPaise === amount);
    phrase = (phrase.slice(0, price.index) + ' ' + phrase.slice(price.index + price[0].length)).trim();
  }
  const count = quantityReference.exec(phrase);
  if (count) phrase = count[1] ?? '';
  if (reference.test(phrase)) return lines;
  const needed = words(phrase);
  if (!needed.length) return [];
  return lines.filter(line => {
    const tokens = new Set(words([line.name, restaurants[line.restaurantId] ?? '', line.dishId].join(' ')));
    return needed.every(word => tokens.has(word));
  });
}

export function budgetRequest(message: string): { limitPaise?: number; target?: Target } | undefined {
  const text = clean(message);
  if (/\b(?:don['’]t|do not|never)\b/.test(text) ||
      !/\b(?:increase|raise|change|set|bump|update)\b[^.!?]{0,40}\bbudget\b|\b(?:higher|larger|bigger)\s+(?:(?:cart|order)\s+)?budget\b/.test(text)) return;
  const amount = /\bbudget\s+(?:to|of|at)\s*(?:₹|inr\s*|rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)/.exec(text)?.[1];
  const specified = amount ? paise(Number(amount.replaceAll(',', ''))) : undefined;
  const target = new RegExp('\\bfor ' + number + ' (.+)$').exec(text);
  return {
    limitPaise: specified,
    ...(target ? { target: { reference: target[2], count: quantity(target[1]), operation: 'set' as const } }
      : /\b(?:add|put) (?:it|this|that)\b/.test(text) ? { target: { reference: '', count: 1, operation: 'add' as const } } : {}),
  };
}

export function budgetApproval(message: string) {
  const text = clean(message);
  if (affirmative.test(text)) return { amount: undefined };
  const match = /^(?:yes,?\s+)?(?:i\s+)?(?:approve|accept|confirm)\s+(?:(?:the|new|temporary|order|cart)\s+)*(?:budget(?:\s+(?:of|to))?\s*)?(?:₹|inr\s*|rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)(?:\s+budget)?$/.exec(text);
  return match ? { amount: paise(Number(match[1].replaceAll(',', ''))) } : undefined;
}

export function budgetCounteroffer(message: string) {
  const match = /^(?:(?:yes,?\s+)?(?:increase|raise|bump|set|make|change|update|reduce|lower|decrease)\s+(?:it|(?:(?:the|my|our|this|current|temporary|cart|order|new)\s+)*budget)\s+(?:to\s+)?|(?:(?:the|my|our|current|temporary|cart|order|new)\s+)*budget\s+is\s+)(?:₹\s*|inr\s*|rs\.?\s*)?(\d+(?:,\d{2,3})*(?:\.\d{1,2})?)(?:\s*(?:rupees|inr))?$/.exec(clean(message));
  return match ? paise(Number(match[1].replaceAll(',', ''))) : undefined;
}
