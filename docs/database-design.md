# Local database design

V1 stores one kitchen in `recipe-getter.db` on the device. Recipes, current stock and pantry defaults share one ingredient catalogue. Quick selection is temporary and has no table. Accounts, cloud synchronization, cooking history and automatic stock deductions are outside this design.

The schema is defined in [migrations.ts](../src/database/migrations.ts). The [domain models](../src/domain/models.ts) use camelCase fields and booleans. [Repositories](../src/repositories/) translate between these models and SQLite.

## Entity relationships

```mermaid
erDiagram
    categories ||..o{ recipes : classifies
    recipes ||--|{ recipe_ingredients : requires
    ingredients ||--o{ recipe_ingredients : appears_in
    ingredients ||--o| inventory : stocked_as
    ingredients ||--o| pantry_staples : configured_as

    categories {
        INTEGER id PK
        TEXT name UK
        INTEGER is_default
    }
    recipes {
        INTEGER id PK
        TEXT name
        INTEGER category_id FK
        TEXT instructions
    }
    ingredients {
        INTEGER id PK
        TEXT name UK
    }
    recipe_ingredients {
        INTEGER recipe_id PK, FK
        INTEGER ingredient_id PK, FK
        REAL quantity
        TEXT unit
    }
    inventory {
        INTEGER ingredient_id PK, FK
        REAL quantity
        TEXT unit
    }
    pantry_staples {
        INTEGER ingredient_id PK, FK
        INTEGER enabled
    }
```

| Relationship | Cardinality and enforcement |
| --- | --- |
| Category to recipes | Zero or more recipes per category. A required foreign key assigns each recipe to exactly one category. |
| Recipe to ingredient lines | One or more lines per saved recipe. The recipe repository enforces the minimum within a transaction. SQLite allows a newly inserted parent to exist briefly without lines. |
| Ingredient to recipe lines | An ingredient may appear in zero or more recipes. Each line references exactly one ingredient. The two keys together allow only one line per ingredient in each recipe. |
| Ingredient to inventory | Zero or one stock record per ingredient. Each stock record references exactly one ingredient. |
| Ingredient to pantry settings | Zero or one setting per ingredient. A setting may exist independently of stock. |

The category choice follows proposed BR-011. If multiple categories become necessary, a separate recipe-to-category relation would replace `recipes.category_id`.

## Relational schema

PK denotes the primary key, FK a foreign key and UK an alternate unique key. An attribute followed by `?` permits SQL `NULL`. All other attributes are required. The first three integer primary keys are allocated by SQLite.

| Relation and attributes | PK | UK | Foreign keys |
| --- | --- | --- | --- |
| `categories(id, name, is_default)` | `id` | `name` | None |
| `recipes(id, name, category_id, instructions?)` | `id` | None | `category_id → categories.id` |
| `ingredients(id, name)` | `id` | `name` | None |
| `recipe_ingredients(recipe_id, ingredient_id, quantity, unit)` | `(recipe_id, ingredient_id)` | None | `recipe_id → recipes.id`, `ingredient_id → ingredients.id` |
| `inventory(ingredient_id, quantity?, unit?)` | `ingredient_id` | None | `ingredient_id → ingredients.id` |
| `pantry_staples(ingredient_id, enabled)` | `ingredient_id` | None | `ingredient_id → ingredients.id` |

### Attributes and constraints

| Attribute | SQLite type | Meaning and rules |
| --- | --- | --- |
| `categories.id`, `recipes.id`, `ingredients.id` | INTEGER | Local identifiers. Renaming a record preserves its identity. |
| `categories.name` | TEXT | Nonblank, trimmed, unique with SQLite NOCASE. The original display case is preserved. |
| `categories.is_default` | INTEGER | 1 for a supplied category, 0 for a custom one. Defaults to 0. The repository permits renaming and removing only custom categories. |
| `recipes.name` | TEXT | Required dish name. Different recipes can share a name. |
| `recipes.category_id` | INTEGER | Points to the assigned category, including custom categories. |
| `recipes.instructions` | TEXT | Optional cooking text, including line breaks. |
| `ingredients.name` | TEXT | Unique canonical ingredient name shared by recipes, inventory and staples. |
| `recipe_ingredients.recipe_id` | INTEGER | Recipe owning this line. |
| `recipe_ingredients.ingredient_id` | INTEGER | Ingredient required for this recipe. |
| `recipe_ingredients.quantity` | REAL | Finite amount strictly greater than zero for one preparation. |
| `recipe_ingredients.unit` | TEXT | Required, exactly one of `g`, `kg`, `ml`, `L`, `count`. |
| `inventory.ingredient_id` | INTEGER | Ingredient whose stock is recorded. |
| `inventory.quantity` | REAL | Unknown if NULL. Otherwise finite and at least zero. |
| `inventory.unit` | TEXT | Same permitted values as recipe units. May be NULL for a known quantity and must be NULL for an unknown quantity. |
| `pantry_staples.ingredient_id` | INTEGER | Ingredient with a pantry preference. |
| `pantry_staples.enabled` | INTEGER | 1 enables default availability, 0 retains a disabled preference. Defaults to 1. This flag supplies no quantity. |

All six tables use [SQLite STRICT typing](https://www.sqlite.org/stricttables.html). The three tables keyed by parent identifiers use `WITHOUT ROWID` so their primary keys must be supplied. The real-number upper bound in the migration is the largest finite double. The repositories reject non-finite input before binding, including NaN that could otherwise be represented as NULL.

### Names and amounts

[Name validation](../src/domain/validation.ts) applies Unicode NFKC normalization, trims surrounding whitespace, collapses internal whitespace and rejects empty names and embedded null characters. Ingredient creation, lookup and rename also lowercase the result. Thus `"  Brown   Rice "` and `"brown rice"` share the same key. The canonical spelling is stored once. The original capitalization and spacing of an ingredient are discarded.

SQLite also checks spacing and enforces case-insensitive uniqueness for ASCII with [NOCASE](https://www.sqlite.org/datatype3.html#collating_sequences). Unicode normalization and lowercasing depend on the repository path. Direct SQL writers would have to apply the same rules. Aliases and singular/plural forms remain separate.

An absent inventory row means no stock entry. A row with NULL quantity means presence only. Zero is a known amount. A missing unit stays unknown. Use `count` explicitly for countable items. The database retains the entered unit and amount. Conversion, rounding and recommendation policies remain separate from storage.

### Changes and deletion

| Action | Result |
| --- | --- |
| Delete an assigned category | RESTRICT. Reassign or delete the recipes first. |
| Delete a recipe | CASCADE removes only its ingredient lines. Shared ingredients, other recipes, inventory and pantry preferences survive. |
| Delete a referenced ingredient | RESTRICT on all three references, including disabled staples. Edit the recipes and remove stock and preferences first. |
| Remove a stock row or pantry setting | The ingredient and its other relationships survive. |
| Change a referenced primary key | ON UPDATE CASCADE propagates the key to every dependent row. Routine edits leave IDs unchanged. |

The category index supports filtered recipe lists. The composite primary key supports ingredient lookups by recipe. A reverse index on `recipe_ingredients.ingredient_id` supports references from the ingredient side. The other foreign keys already have primary-key indexes.

## Functional dependencies and 3NF

The following are the nontrivial dependencies implied by the identifiers and business rules. Name keys use the comparison rules described above.

| Relation | Functional dependencies |
| --- | --- |
| categories | `id → name, is_default` and `name → id, is_default` |
| recipes | `id → name, category_id, instructions` |
| ingredients | `id → name` and `name → id` |
| recipe_ingredients | `(recipe_id, ingredient_id) → quantity, unit` |
| inventory | `ingredient_id → quantity, unit` |
| pantry_staples | `ingredient_id → enabled` |

1. **First normal form.** Each field holds one value. Ingredients appear as individual rows, so a recipe needs no list column or repeating ingredient fields.
2. **Second normal form.** The only composite key is the recipe and ingredient pair. An amount depends on both. Rice may require 150 g in one dish and 300 g in another, and the other ingredients of each dish have their own amounts.
3. **Third normal form.** Every determinant above is a candidate key. Category names stay with categories, ingredient names stay with ingredients, and each stock amount or pantry preference depends directly on its ingredient. Renaming rice therefore changes one row and cannot leave a stale copy in a recipe.

## Initialization and migration safety

The [root layout](../src/app/_layout.tsx) supplies [Expo SQLiteProvider](https://docs.expo.dev/versions/latest/sdk/sqlite/) with a stable database name and initialization callback. Screens mount after initialization succeeds. The callback enables and verifies [foreign keys on the connection before beginning a transaction](https://www.sqlite.org/foreignkeys.html#fk_enable).

| SQLite user_version | Change applied once |
| --- | --- |
| 0 → 1 | Create categories, recipes, ingredients, recipe lines, inventory and indexes. Seed Base, Meat Dish and Veggie Dish. |
| 1 → 2 | Add pantry settings. Reuse matching ingredients and seed enabled entries for salt, black pepper, sugar, cooking oil, cumin, turmeric and paprika. Leave inventory untouched. |

The runner reads `PRAGMA user_version` under a write lock. It applies only pending steps and advances the version inside the same transaction. A failure rolls back all pending schema changes, data and version updates. Reopening the current version never reseeds deleted items, changes disabled settings or replaces user rows. Unknown newer versions and conflicting unversioned schemas fail without an automatic reset. Append migrations in order and never edit an already released migration.

## Repository boundaries and trade-offs

- Pass the initialized Expo connection from `useSQLiteContext()` into the repository functions. Categories and ingredients expose create, get, list, rename and remove. Ingredients also support normalized lookup. Stock and pantry settings expose create, get, list, update and remove by ingredient ID.
- Recipes expose create, get, list, update and remove. Lists return summaries and optionally filter by category. A detail read includes lines in ingredient ID order. Editing replaces the complete line set within the same transaction. There is no independent operation that can delete a recipe’s final line.
- Values are bound to SQL parameters. Schema statements are fixed. The version pragma uses an internal migration number. A failed constraint rejects the operation. Missing reads return NULL and a mutation that matches no editable row returns false.
- The [connection helper](../src/database/connection.ts) serializes operations per connection. A read cannot see partially replaced lines and a concurrent write cannot accidentally join another write’s transaction. Inside a queued operation use that connection directly. Nesting another queued repository call would wait on itself. This trades parallelism for predictable behaviour in a single household profile.
- One stock entry per ingredient avoids double counting but cannot represent multiple batches. REAL supports fractional measurements with floating-point precision. Recipe lines allow one amount per ingredient and have no custom presentation order. These are storage choices for V1.

## Verification

Use the Node version in `.nvmrc`. Run `npm test -- --selectProjects SQLite` for the database suites or `npm test` for all projects. Run `npm run typecheck` and `npm run lint` for static checks.

| Environment | What it verifies |
| --- | --- |
| Real SQLite via Node’s `node:sqlite` | [The test adapter](../tests/database/nodeDatabase.ts) maps Expo method signatures to real prepared statements. Production migrations, transactions and repositories execute against isolated in-memory databases and a temporary on-disk file. The adapter starts with foreign keys disabled. |
| iOS and Android Jest navigation presets | The native SQLite provider is mocked. These tests cover tab behaviour only. |
| Physical device | Native module loading, app restarts and the device’s database file require a device run. A JavaScript bundle export alone cannot verify them. |
