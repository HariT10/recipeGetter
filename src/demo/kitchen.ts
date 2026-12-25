import type { Database } from '@/database/connection';
import { initializeDatabase } from '@/database/migrations';
import type { Unit } from '@/domain/models';
import { validateDraft } from '@/domain/recipeForm';
import { categories } from '@/repositories/categories';
import { inventory } from '@/repositories/inventory';
import { recipes } from '@/repositories/recipes';

type Item = [string, number, Unit];
type Dish = [string, string, ...Item[]];

const oil: Item = ['cooking oil', 1, 'tbsp'];
const salt: Item = ['salt', 0.5, 'tsp'];
const onion: Item = ['onion', 1, 'count'];
const leaves: Item = ['curry leaves', 8, 'count'];
const mustard: Item = ['mustard seeds', 0.5, 'tsp'];
const coconut: Item = ['grated coconut', 0.5, 'cup'];
const milk: Item = ['coconut milk', 200, 'ml'];
const turmeric: Item = ['turmeric', 0.25, 'tsp'];
const chilli: Item = ['chilli powder', 1, 'tsp'];
const pepper: Item = ['black pepper', 1, 'tsp'];
const lime: Item = ['lime juice', 1, 'tbsp'];
const garlic: Item = ['garlic cloves', 3, 'count'];
const ginger: Item = ['ginger', 10, 'g'];
const tomato: Item = ['tomato', 2, 'count'];
const green: Item = ['green chilli', 2, 'count'];
const spice: Item = ['roasted curry powder', 2, 'tsp'];
const rice: Item = ['white rice', 300, 'g'];
const water: Item = ['water', 600, 'ml'];
const chicken: Item = ['chicken', 600, 'g'];
const temper = [oil, mustard, leaves, salt];
const curry = [oil, onion, garlic, leaves, turmeric, salt];

const menu: Record<string, Dish[]> = {
  Base: [
    ['Steamed samba rice', 'Rinse the rice. Simmer covered in water until tender and rest off the heat.', rice, water],
    ['Kiribath', 'Cook the rice until soft. Stir in salted coconut milk, cook until thick and press onto a plate. Cut into diamonds.', rice, water, milk, salt],
    ['Lemon rice', 'Steam the rice and cool slightly. Temper mustard, leaves, turmeric and peanuts in oil. Toss with rice, salt and lime.', rice, water, ...temper, turmeric, lime, ['peanuts', 40, 'g']],
    ['Ven pongal', 'Toast the moong dal and simmer with rice and water until soft. Fry ginger, cumin and pepper in ghee and stir in with salt.',
      ['white rice', 180, 'g'], ['moong dal', 80, 'g'], ['water', 1, 'L'], ['ghee', 2, 'tbsp'], ginger, ['cumin', 1, 'tsp'], pepper, salt],
    ['String hoppers', 'Mix salted rice flour with hot water into soft dough. Press into nests and steam until cooked.',
      ['rice flour', 300, 'g'], ['water', 350, 'ml'], salt],
  ],
  'Meat Dish': [
    ['Sri Lankan chicken curry', 'Soften onion, garlic and curry leaves in oil. Add chicken and spices, then simmer in coconut milk until cooked through.', chicken, ...curry, spice, chilli, milk],
    ['Chettinad pepper chicken', 'Fry onion, leaves, ginger and garlic. Add fennel, turmeric and chicken. Cook covered until done, then dry fry with pepper.', chicken, ...curry, ginger, pepper, ['fennel seeds', 1, 'tsp']],
    ['Meen kuzhambu', 'Fry the aromatics and spices. Cook down tomatoes, add tamarind and water, then simmer fish until cooked through.',
      ['seer fish', 400, 'g'], ...curry, tomato, chilli, ['tamarind paste', 1, 'tbsp'], ['water', 250, 'ml']],
    ['Devilled chicken', 'Sear seasoned chicken in oil until cooked through. Toss over high heat with onion, peppers, soy sauce and ketchup.',
      chicken, onion, oil, pepper, ['bell pepper', 1, 'count'], ['soy sauce', 1, 'tbsp'], ['tomato ketchup', 2, 'tbsp']],
    ['Jaffna prawn curry', 'Fry the aromatics and curry powder. Simmer in coconut milk, add prawns and cook until opaque.', ['prawns', 350, 'g'], ...curry, spice, milk],
    ['Kerala beef fry', 'Cook beef with ginger, garlic and spices until tender. Fry with onion, leaves and coconut until browned.', ['beef', 500, 'g'], ...curry, pepper, ginger, coconut],
    ['Fish ambul thiyal', 'Soak goraka and grind with garlic and pepper. Coat tuna, add curry leaves and simmer gently until cooked and dry.',
      ['tuna', 500, 'g'], ['goraka', 15, 'g'], garlic, pepper, leaves, salt, ['water', 150, 'ml']],
    ['Squid roast', 'Fry the onion, garlic, leaves and spices. Reduce tomatoes to a thick sauce and stir fry cleaned squid until cooked.', ['squid', 400, 'g'], ...curry, chilli, tomato],
  ],
  'Veggie Dish': [
    ['Parippu curry', 'Simmer rinsed lentils with turmeric and water. Stir in coconut milk and salt. Finish with onion, garlic and leaves fried in oil.',
      ['red lentils', 180, 'g'], ['water', 400, 'ml'], ...curry, milk],
    ['Beans poriyal', 'Temper mustard and leaves in oil. Add sliced beans and salt, cover until tender and finish with coconut.', ['green beans', 250, 'g'], ...temper, coconut],
    ['Aloo fry', 'Temper mustard and leaves. Toss diced potatoes with spices and salt. Cover until tender and fry uncovered until crisp.',
      ['potatoes', 400, 'g'], ...temper, turmeric, chilli],
    ['Carrot sambol', 'Grate the carrots. Mix with chopped onion, green chilli, coconut, salt and lime.', ['carrots', 200, 'g'], coconut, onion, green, lime, salt],
    ['Beetroot curry', 'Soften onion, garlic and leaves. Add sliced beetroot and spices. Simmer with coconut milk until tender.', ['beetroot', 300, 'g'], ...curry, milk, green],
    ['Cabbage thoran', 'Temper mustard and leaves, stir in shredded cabbage and turmeric and steam covered. Finish with coconut.', ['cabbage', 350, 'g'], ...temper, coconut, turmeric],
    ['Brinjal moju', 'Pan fry sliced brinjal until golden. Toss with onion, mustard, vinegar and sugar and let it rest.', ['brinjal', 450, 'g'], oil, onion, mustard, ['vinegar', 2, 'tbsp'], ['sugar', 1, 'tsp']],
    ['Okra pepper fry', 'Slice dry okra. Temper leaves and mustard in oil, then fry okra uncovered with salt and pepper.', ['okra', 300, 'g'], ...temper, pepper],
  ],
  Accompaniments: [
    ['Pol sambol', 'Pound chilli, onion and salt. Fold in grated coconut and squeeze in lime.', coconut, chilli, onion, salt, lime],
    ['Coconut chutney', 'Blend coconut, green chilli and roasted gram with water. Pour hot mustard and curry leaf tempering over the chutney.',
      coconut, green, ['roasted gram', 30, 'g'], ['water', 80, 'ml'], ...temper],
    ['Cucumber pachadi', 'Mix grated cucumber with yogurt and salt. Top with mustard and curry leaves tempered in oil.', ['cucumber', 1, 'count'], ['yogurt', 200, 'g'], ...temper],
  ],
};

const stock: [string, number, Unit][] = [
  ['white rice', 2, 'kg'], ['water', 5, 'L'], ['coconut milk', 1, 'L'], ['cooking oil', 500, 'ml'],
  ['salt', 10, 'tbsp'], ['mustard seeds', 12, 'tsp'], ['curry leaves', 50, 'count'], ['turmeric', 8, 'tsp'],
  ['onion', 7, 'count'], ['garlic cloves', 15, 'count'], ['ginger', 65, 'g'], ['tomato', 5, 'count'],
  ['chilli powder', 15, 'tsp'], ['black pepper', 10, 'tsp'], ['roasted curry powder', 6, 'tbsp'],
  ['lime juice', 100, 'ml'], ['peanuts', 120, 'g'], ['moong dal', 300, 'g'], ['rice flour', 150, 'g'],
  ['chicken', 1, 'kg'], ['seer fish', 450, 'g'], ['fennel seeds', 6, 'tsp'], ['tamarind paste', 60, 'ml'],
  ['bell pepper', 2, 'count'], ['soy sauce', 150, 'ml'], ['tomato ketchup', 200, 'ml'], ['prawns', 200, 'g'],
  ['beef', 600, 'g'], ['tuna', 300, 'g'], ['red lentils', 500, 'g'], ['green beans', 350, 'g'],
  ['potatoes', 1, 'kg'], ['carrots', 450, 'g'], ['beetroot', 400, 'g'], ['cabbage', 500, 'g'],
  ['brinjal', 250, 'g'], ['vinegar', 100, 'ml'], ['yogurt', 400, 'g'], ['cucumber', 2, 'count'],
];

export async function seedDemo(db: Database & { databasePath: string }) {
  if (db.databasePath !== ':memory:') throw new Error('Samples require a temporary demo kitchen.');
  await initializeDatabase(db);
  if ((await recipes.list(db)).length) return;
  await categories.create(db, 'Accompaniments');
  for (const category of await categories.list(db)) {
    for (const [name, instructions, ...items] of menu[category.name]) {
      const { input } = validateDraft({
        name, instructions, categoryId: category.id,
        lines: items.map(([ingredient, quantity, unit], key) => ({ key, name: ingredient, amount: String(quantity), unit })),
      });
      if (!input) throw new Error(`Invalid sample recipe: ${name}`);
      await recipes.create(db, input);
    }
  }
  for (const [name, quantity, unit] of stock) await inventory.saveByName(db, { name, quantity, unit });
  for (const name of ['grated coconut', 'green chilli', 'ghee']) {
    await inventory.saveByName(db, { name, quantity: null, unit: null });
  }
}
