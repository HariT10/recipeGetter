import type { Ingredient, Unit } from './models';
import type { IngredientDraft } from './recipeForm';
import { normalizeSpacing, parseDecimal, quantityText } from './validation';

const aliases: Record<Unit, string[]> = {
  g: ['g', 'gm', 'gms', 'gram', 'grams'], kg: ['kg', 'kgs', 'kilogram', 'kilograms'],
  ml: ['ml', 'millilitres', 'milliliters', 'millilitre', 'milliliter'],
  L: ['l', 'litre', 'liter', 'litres', 'liters'], cup: ['cup', 'cups'],
  tbsp: ['tbsp', 'tbsps', 'tbs', 'tablespoon', 'tablespoons'],
  tsp: ['tsp', 'tsps', 'teaspoon', 'teaspoons'], pinch: ['pinch', 'pinches'],
  count: ['count', 'piece', 'pieces', 'pc', 'pcs'],
};
const byAlias = new Map(Object.entries(aliases).flatMap(([unit, names]) =>
  names.map(name => [name, unit as Unit] as const)));

type Parsed = Omit<IngredientDraft, 'key'>;

function parseLine(text: string): Parsed | null {
  const flexible = /^(.+?)\s+(as needed|to taste)$/i.exec(text);
  if (flexible && /^\p{L}/u.test(text)) {
    return { name: flexible[1], amount: '', unit: flexible[2] === 'to taste' ? 'To taste' : 'As needed' };
  }
  const match = /^(\d+ \d+\/\d+|\d+\/\d+|\d*[¼½¾]|\d*[.,]\d+|\d+)(\s*)(.+)$/.exec(text);
  if (!match) return null;
  const quantity = parseDecimal(match[1]);
  const [first, ...rest] = match[3].split(' ');
  const unit = byAlias.get(first.replace(/\.$/, ''));
  if (!quantity || (!match[2] && !unit)) return null;
  if (unit && byAlias.has(rest[0])) return null;
  const name = unit ? rest.join(' ') : match[3];
  if (!/^\p{L}/u.test(name) || /\d|[/:;]| to taste$| as needed$/.test(name)
    || /^(oz|ounces?|lbs?|pounds?|c|t|cloves?|bunch(es)?|cans?|bags?|packs?|handfuls?|of|to)\b/.test(name)) return null;
  return { name, amount: quantityText(quantity), unit: unit ?? 'count' };
}

function singular(name: string) {
  if (/^(tomatoes|potatoes)$/.test(name)) return name.slice(0, -2);
  return name.replace(/([^s])s$/, '$1');
}

export function previewIngredients(text: string, existing: IngredientDraft[], catalogue: Ingredient[]) {
  const seen = new Set(existing.map(line => normalizeSpacing(line.name).toLowerCase()));
  const names = new Set(catalogue.map(item => item.name));
  const lines: Parsed[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    // Parse the amount before NFKC can turn symbols into fraction slashes.
    const text = raw.trim().replace(/\s+/g, ' ').replace(/(\d) ([¼½¾])/, '$1$2').toLowerCase();
    if (!text) return;
    const line = parseLine(text);
    if (!line) {
      errors.push('Line ' + (index + 1) + ' — check the amount, unit and name.');
      return;
    }
    line.name = normalizeSpacing(line.name);
    const base = singular(line.name);
    if (!names.has(line.name) && names.has(base)) line.name = base;
    if (seen.has(line.name) || seen.has(base) || [...seen].some(name => singular(name) === line.name)) {
      errors.push('Line ' + (index + 1) + ' — ' + line.name + ' is already included.');
      return;
    }
    seen.add(line.name);
    lines.push(line);
  });
  return { lines, errors };
}
