import type { Constraints } from '../models/account.js';
import { normalizeAllergens } from '../validators/input.js';
import { paise } from '../services/catalog.js';

export function preferencesFromMessage(previous: Constraints, message: string): Constraints {
  const diets = [...previous.diets];
  if (/\bjain\b/i.test(message)) diets.push('jain');
  if (/\b(?:vegetarian|veg)\b/i.test(message.replace(/\b(?:non[ -]?(?:vegetarian|veg)|ovo[ -]vegetarian)\b/gi, ''))) diets.push('veg');
  if (/\b(?:eggetarian|ovo[ -]vegetarian)\b/i.test(message)) diets.push('eggetarian');
  const allergy = /\ballergic to\s+([^.!?;]+)/i.exec(message)?.[1]?.split(/\s+and\s+(?:i\b|want\b|find\b|show\b)|,|\s+and\s+/i)
    .map(value => value.trim()).filter(value => value.length > 0 && value.length <= 120) ?? [];
  const match = /(?:under|at most|up to|budget(?:\s+is|\s+of)?)\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d{1,2})?)(?![\d,]|\.\d|\s*(?:minutes?|mins?|hours?|hrs?|km)\b)/i.exec(message);
  const amount = match ? Number(match[1].replaceAll(',', '')) : 0;
  const budgetPaise = amount >= .01 && amount <= 1_000_000
    ? Math.min(previous.budgetPaise ?? Infinity, paise(amount)) : previous.budgetPaise;
  return {
    diets: [...new Set(diets)], allergens: normalizeAllergens([...previous.allergens, ...allergy]),
    ...(typeof budgetPaise === 'number' ? { budgetPaise } : {}),
  };
}
