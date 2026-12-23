# Software Requirements Specification for recipeGetter

## 1. Introduction

recipeGetter helps a household cook answer “What can I make today?” The cook can choose one dish or assemble a meal from personal recipes, using a saved kitchen inventory or a quick selection of ingredients.

V1 runs offline on iOS and Android with one local profile. V2 introduces accounts and cloud services. Section 10 distinguishes the initial project setup from the complete V1 product.

### How to read this specification

- **Confirmed** means the capability or constraint comes from the project brief or engineering guidelines. An optional capability is confirmed even when a cook can skip it.
- **Proposed** marks a suggested feature, operating rule or measurement that needs approval. **Open** decisions in section 9 have no agreed answer yet.
- **MoSCoW priorities apply to V1.** **Must** is essential, **Should** is a deferrable target and **Could** is a stretch goal. **V2** and **Later** both mean **Won’t** for V1. V2 is planned work. Later retains requirements without assigning a release. Proposed rules and targets still need approval.
- FR identifies a functional requirement, NFR a quality requirement, BR a business rule and CON a constraint. Section 12 links these identifiers to acceptance criteria (AC).

### Terms

| Term | Meaning |
| --- | --- |
| Dish | One recipe considered on its own or as part of a meal. |
| Complete meal | A combination of dishes covering all categories the cook requested. |
| Available | The ingredient is listed in the active source or covered by an applicable pantry default. Its amount may be unknown. |
| Verified | The recorded amount covers the entire requirement in comparable units. |
| Eligible | A candidate that passes the active recipe source, category and ingredient rules before ranking or random selection. |

## 2. Problem Statement

Household cooks often remember what they have without knowing exact quantities. Requiring a complete inventory before suggesting dinner adds work. Checking each dish separately also gives misleading results when two dishes need the same ingredient. Two dishes that each need 150 g of rice can each fit a stock of 200 g, yet the meal is 100 g short.

Cooks need a quick way to find familiar dishes, understand what they can actually make and vary meals over time.

## 3. Project Objectives

| ID | Outcome | Evidence |
| --- | --- | --- |
| OBJ-001 | Let a cook find a dish without first building an inventory or typing quantities. | AC-009, AC-017 |
| OBJ-002 | Show what a whole meal requires and where quantities are uncertain. | AC-011, AC-012, AC-013 |
| OBJ-003 | Start with local recipes and keep core suggestions available without AI. Add account isolation and history-based ranking in V2. | AC-018, AC-002, AC-015 |
| OBJ-004 | Make the everyday workflow accessible to non-technical users on both mobile platforms. | AC-017, AC-023 |

## 4. Project Scope

V1 covers local recipes, default and custom categories, inventory, pantry staples, quick selection, and dish and complete meal suggestions including Surprise Me. One profile on the device owns all saved data. The app opens without registration, authentication or a network connection. Inventory changes are manual.

Standard recommendations use only saved recipes. AI assistance is a V1 stretch goal. **Explore** is the separate, optional path for generated recipes. V2 adds cloud synchronization, account isolation, cooking history, automatic deductions after confirmation and advanced AI personalization.

## 5. Stakeholders

| Stakeholder | Primary interest |
| --- | --- |
| Household cooks, including people with limited technical experience or accessibility needs | Find a feasible meal quickly, control personal data and understand shortages. |
| Product owner | Resolve open decisions and approve release priorities and acceptance targets. |
| Design and engineering team | Deliver consistent offline interactions, V2 account isolation and explainable ingredient checks. |
| Testers and representative household users | Verify the rules and evaluate everyday tasks on iOS and Android. |

## 6. Functional Requirements

All capabilities in this section are **confirmed**. Each row states what the system must support when that capability ships. Section 8 separates confirmed rules from proposed ways to handle cases the brief leaves open.

### 6.1 Recipe management

| ID | Priority | Requirement |
| --- | --- | --- |
| FR-001 | Must | Let the cook save a recipe with a dish name, category, at least one ingredient and a quantity for each ingredient. Accept a unit with each measured quantity. |
| FR-002 | Must | List the cook’s saved recipes and open any one to show its stored details. |
| FR-003 | Must | Let the cook edit any stored recipe field and use the saved changes on the next view and recommendation request. |
| FR-004 | Must | Let the cook delete a recipe and exclude it from subsequent collection views and saved-recipe suggestions. |
| FR-005 | Must | Allow the cook to add, edit, view or omit cooking instructions independently of the required fields. |
| FR-006 | Later | Allow a cook to attach, view and remove recipe photos. A recipe can be saved without a photo. |
| FR-007 | Must | When instructions exist, let the cook expand and collapse them on the recipe view without losing the other details. |

### 6.2 Category management

| ID | Priority | Requirement |
| --- | --- | --- |
| FR-008 | Must | Provide **Base**, **Meat Dish** and **Veggie Dish** when the local profile is first initialized. |
| FR-009 | Must | Let the cook create, rename and delete personal custom categories. A rename must preserve recipe assignments. |
| FR-010 | Must | Let the cook assign a default or custom category when creating a recipe and change the assignment later. |
| FR-011 | Must | Filter the recipe list by the selected category and restore the full personal list when the filter is cleared. |

### 6.3 Kitchen inventory

| ID | Priority | Requirement |
| --- | --- | --- |
| FR-012 | Must | Let the cook list, add, update and remove ingredients in the local profile’s persistent inventory. |
| FR-013 | Must | Allow inventory items to be saved by name alone or with a quantity and an optional measurement unit. |
| FR-014 | Must | Convert compatible measurements to a common unit when totalling requirements and comparing stock. Apply the same conversions to deductions in V2. |
| FR-015 | Must | Let the cook configure which pantry staples and spices are treated as available by default and turn each default off. |
| FR-016 | V2 | After cooking a dish or meal, automatically calculate its combined deductions. Apply them only after the cook confirms. Allow the cook to decline. |

### 6.4 Quick ingredient selection

| ID | Priority | Requirement |
| --- | --- | --- |
| FR-017 | Must | Let the cook select and deselect ingredient names and request dish or meal suggestions without entering quantities or maintaining inventory. |
| FR-018 | Must | Leave saved inventory unchanged when starting, editing, submitting, clearing or leaving quick selection. |

### 6.5 Recommendation engine

| ID | Priority | Requirement |
| --- | --- | --- |
| FR-019 | Must | Use only the current cook’s saved recipes for default recommendations, even when there are no matches. |
| FR-020 | Must | Recommend individual dishes using the chosen ingredients or saved inventory and any selected category filter. |
| FR-021 | Must | Let the cook choose desired meal categories and request complete combinations covering those categories. |
| FR-022 | Must | Combine the ingredient requirements of all dishes in each candidate meal before deciding whether stock is sufficient. |
| FR-023 | Must | Show which ingredients are missing, which have a measurable shortfall and which are present with unverified quantities. Distinguish these outcomes from verified sufficiency. |
| FR-024 | Must | Provide **Surprise Me** to choose a random eligible dish or complete meal under the current selections. |
| FR-025 | V2 | Rank eligible dishes and meals using the cook’s favourites and cooking history. For meals, also consider which dishes have been cooked together. |
| FR-026 | V2 | Reduce repetition by giving recently cooked dishes and combinations lower priority when otherwise equivalent alternatives exist. |

### 6.6 User management and cloud synchronization

| ID | Priority | Requirement |
| --- | --- | --- |
| FR-027 | V2 | Allow a new user to register an individual account. |
| FR-028 | V2 | Authenticate returning users, reject invalid sign-ins and allow a signed-in user to sign out. |
| FR-029 | V2 | Keep each user’s recipes, categories, inventory, pantry defaults, preferences, favourites and cooking history independent. |
| FR-030 | V2 | Let the cook view and change personal preferences and apply saved values on the next session. |
| FR-031 | V2 | Let the cook mark and unmark saved recipes as favourites and see the current state. |
| FR-032 | V2 | Let the cook record a cooked dish or meal and view when it was cooked and which dishes were cooked together. |
| FR-040 | V2 | Synchronize a signed-in cook’s saved data across devices. Preserve changes made offline until the next successful synchronization. |

### 6.7 Navigation

| ID | Priority | Requirement |
| --- | --- | --- |
| FR-033 | Must | Show exactly three bottom tabs in order, **Home**, **My Kitchen** and **Recipes**. Open Home on a normal launch. Selecting a tab displays its screen and marks it active. |

### 6.8 Optional AI assistance

| ID | Priority | Requirement |
| --- | --- | --- |
| FR-034 | Could | On request, use AI to populate editable recipe fields from information supplied by the cook. Keep manual entry available. |
| FR-035 | Could | On request, generate cooking instructions for a recipe and let the cook accept or discard them. |
| FR-036 | Could | Offer new AI-generated recipe suggestions only through a separate, user-initiated **Explore** flow. |
| FR-037 | Could | If Explore ships, validation is mandatory. Check required recipe fields, category and ingredient constraints before display. Exclude suggestions that fail validation. |
| FR-041 | V2 | Let the cook opt into advanced AI personalization using approved preferences and cooking history. Enforce eligibility and retain standard ranking when AI is unavailable or disabled. |

## 7. Non-Functional Requirements

### 7.1 Confirmed quality requirements

| ID | Priority | Requirement |
| --- | --- | --- |
| NFR-001 | Must | Support the same core workflows on native iOS and Android. Identical saved data and selections must yield the same eligible set and ingredient assessments on both platforms. |
| NFR-002 | Must | Preserve saved data across app restarts on the same device. In V2 also restore account data after sign-out and sign-in to the same account. |
| NFR-003 | V2 | Deny unauthenticated access to personal data and prevent one account from reading or changing another account’s records through the app or API. |
| NFR-004 | Must | Validate user input before saving. Identify invalid fields, preserve previously saved values on failure and allow correction. |
| NFR-005 | Must | Keep every core workflow usable with AI disabled or unavailable, including standard suggestions and Surprise Me. This also applies to V2 history and deductions. |
| NFR-006 | Must | Keep mobile screens uncluttered, use large accessible controls and minimize navigation. Let a cook select existing ingredients and categories and request suggestions without typing or visiting unrelated tabs. |
| NFR-011 | Must | With networking disabled, allow launch and all V1 core workflows, including saving and reopening local changes, without a login, server response or AI request. |

### 7.2 Proposed quality targets

The following targets make ease of use, accessibility and responsiveness measurable. They require product review before becoming release gates.

| ID | Priority | Target |
| --- | --- | --- |
| NFR-007 | Must | Give interactive controls a touch area of at least 44 × 44 points on iOS and 48 × 48 density-independent pixels on Android. |
| NFR-008 | Must | Give controls accessible names and announce selection and ingredient states with VoiceOver and TalkBack. Convey each ingredient state in text as well as any colour coding. |
| NFR-009 | Should | In a first-use test, at least 4 of 5 non-technical household cooks per platform should find a matching saved dish from three supplied ingredients within 60 seconds and two screen changes from Home, without coaching or keyboard input. |
| NFR-010 | Should | Display results or a no-match message within 2 seconds for at least 95 of 100 standard meal requests per platform under the workload in AC-024. |

## 8. Business Rules

### 8.1 Confirmed rules

| ID | Priority | Rule |
| --- | --- | --- |
| BR-001 | Must | A meal is complete only if every requested category is represented. A partial match cannot be labelled complete. |
| BR-002 | Must | For each ingredient, sum all comparable requirements across the candidate before comparing with the available amount. Count the same stock only once. |
| BR-003 | Must | **Missing** means the ingredient has no entry in the active source or applicable defaults. Identify it by name. |
| BR-004 | Must | **Insufficient** means a known, comparable amount falls below the total required. Show the shortfall in a compatible unit. |
| BR-005 | Must | **Present, quantity unverified** means the ingredient is available but the quantity is unknown or cannot be compared reliably. A presence-only selection cannot verify any amount. |
| BR-006 | Must | **Verified sufficient** requires a known comparable amount greater than or equal to the requirement. Exact equality is sufficient. |
| BR-007 | Must | Mark a dish or meal as verified only when every required ingredient meets BR-006. Never infer a conversion between incompatible units. |
| BR-008 | Must | Surprise Me draws only from the eligible set for the current request. With no eligible candidates, report no match and keep the constraints in force. |
| BR-009 | Must | Selecting, viewing or recommending a dish cannot consume stock. V1 never deducts stock automatically. In V2 apply a confirmed deduction once per cooking event. Declining leaves stock unchanged. |
| BR-010 | Could | Explore is optional. If enabled, it must enforce required recipe fields, requested categories and the same ingredient checks as saved recipes. AI output cannot override eligibility. |

### 8.2 Proposed rules pending product decisions

These rules provide concrete examples for review. The linked decisions in section 9 remain open.

| ID | Priority | Proposed behaviour | Decision |
| --- | --- | --- | --- |
| BR-011 | Must | Assign one category to each recipe and choose exactly one distinct dish per requested category. Require reassignment before deleting a custom category that is in use. | OD-001 |
| BR-012 | Must | Use the selected source plus enabled staples and spices. Defaults supply presence only. In inventory mode an explicit stock amount takes precedence. In quick mode ignore saved quantities. | OD-002 |
| BR-013 | Must | Allow verified and unverified candidates when all ingredients are present and none is known to be short. Show missing or insufficient ingredients as reasons for exclusion. Keep excluded candidates out of Surprise Me. | OD-003 |
| BR-014 | V2 | For standard suggestions, prefer combinations absent from the last five cooking events, then fewer dishes used in those events, then more favourites. For a single dish skip the combination comparison. Keep a sole eligible option available. | OD-004 |
| BR-015 | V2 | Record cooking separately from stock confirmation. In inventory mode show each proposed deduction, skip unknown or insufficient amounts and prevent negative balances. Offer no deduction in quick mode. | OD-005 |
| BR-016 | Must | Match ingredient names after trimming surrounding spaces and ignoring case. Initially convert grams and kilograms, and millilitres and litres. Compare counts only with counts of the same item. | OD-006 |

## 9. Assumptions and Constraints

### 9.1 Confirmed constraints

| ID | Priority | Constraint |
| --- | --- | --- |
| CON-001 | Must | Build the native iOS and Android client with React Native, Expo, Expo Router and TypeScript in strict mode. |
| CON-002 | V2 | Introduce a Python FastAPI backend and PostgreSQL for cloud persistence, authentication and synchronization. |
| CON-003 | Must | Keep business logic independent of UI and persistence. Use Jest and React Native Testing Library for mobile tests and Pytest for the V2 backend. |
| CON-004 | Must | Keep credentials and API keys out of source code. Use environment variables for configuration. Never distribute private service credentials in the app. |
| CON-005 | Must | Use Expo SQLite for persistent storage on the device. V1 uses a single local profile and has no backend or authentication. |

### 9.2 Working assumptions

| ID | Assumption to validate | Effect if it changes |
| --- | --- | --- |
| A-001 | A local profile represents one personal kitchen. In V2 each account has its own kitchen. | A shared kitchen would require ownership and permission rules. |
| A-002 | A saved recipe’s quantities describe one preparation at its recorded yield. | Other yields would require an agreed scaling and rounding policy. |
| A-003 | Connectivity is available for V2 sign-in and synchronization. V1 acceptance tests run offline. | Cloud changes may remain pending until connectivity returns. |

### 9.3 Open product decisions

Resolve each question before accepting the affected behaviour. OD-004, OD-005, OD-007, OD-008 and OD-011 concern V2. OD-009 applies only if AI is enabled. These decisions can remain open during navigation setup.

| ID | Question | Affected requirements |
| --- | --- | --- |
| OD-001 | Can recipes have multiple categories, can a meal include multiple dishes per category, and what happens to assigned recipes on category deletion? | FR-009, FR-010, FR-021, BR-011 |
| OD-002 | Should quick selection include pantry defaults or consult inventory? How should a default interact with explicit stock? | FR-015, FR-017, BR-012 |
| OD-003 | Quick selection must work without quantities. Should unverified amounts also qualify in inventory mode and Surprise Me? Where should near matches and their shortfalls appear? | FR-017, FR-023, FR-024, BR-013 |
| OD-004 | How far back should history count, and how should favourites, individual repetition and repeated combinations be balanced? | FR-025, FR-026, BR-014 |
| OD-005 | When is cooking recorded, what can be deducted for unverified or short items, and can a quick result lead to a later inventory update? | FR-016, FR-018, FR-032, BR-015 |
| OD-006 | Which ingredient aliases, units, conversions, precision and rounding rules are supported? How are unitless amounts interpreted? | FR-013, FR-014, BR-016 |
| OD-007 | Which sign-in methods and recovery options are supported? Which personal preferences can a cook change beyond pantry defaults? | FR-027, FR-028, FR-030 |
| OD-008 | What history should remain when a recipe is changed or deleted? | FR-003, FR-004, FR-032 |
| OD-009 | What data may AI receive, what consent is needed and how can an Explore result become a saved recipe? | FR-034 to FR-037, FR-041, BR-010 |
| OD-010 | Which OS versions, devices and proposed quality targets define acceptance? Which network profile applies to V2 cloud tests? | NFR-001, NFR-007 to NFR-011 |
| OD-011 | How should V2 link local data to a new account and resolve conflicting edits from different devices? | FR-029, FR-040 |

## 10. MVP Scope

### 10.1 Approved V1

| Priority | Scope | References |
| --- | --- | --- |
| Must | Local recipe creation, viewing, editing and deletion, optional expandable instructions, default and custom categories, assignment and filtering. | FR-001 to FR-005, FR-007 to FR-011 |
| Must | Persistent inventory with optional quantities, basic compatible conversions, configurable staples and spices, and temporary ingredient selection that leaves stock unchanged. | FR-012 to FR-015, FR-017, FR-018 |
| Must | Saved-recipe dishes and complete meals by selected category, combined requirements, missing and insufficient ingredient reporting, unverified quantities and Surprise Me. | FR-019 to FR-024, BR-001 to BR-009 |
| Must | Three bottom tabs, one local profile, offline persistence, validation, accessibility and core usability without AI. | FR-033, NFR-001, NFR-002, NFR-004 to NFR-006, NFR-011, CON-001, CON-003 to CON-005 |
| Must, pending approval | Resolve the detailed accessibility, category, ingredient source, eligibility and measurement policies. | NFR-007, NFR-008, BR-011 to BR-013, BR-016 |
| Should, pending approval | Measure first-use success and response time. | NFR-009, NFR-010 |
| Could | Optional AI entry, instruction generation or Explore. Explore requires validation whenever included. | FR-034 to FR-037, BR-010 |
| Won’t | Accounts, backend, cloud sync, history, stock deductions and advanced AI personalization are V2 work. Other deferred capabilities are listed in section 11. | Sections 11.1 and 11.2 |

### 10.2 Initial project setup

The first implementation milestone is the Expo project, development checks and three navigable placeholder screens. Verify tab order, active state and screen changes in AC-017 and the mobile tooling in AC-019. SQLite is installed for future persistence. Data models, product workflows and AI are outside this milestone.

## 11. Future Enhancements

### 11.1 Planned V2

- Add authentication, independent accounts and cloud synchronization using FastAPI and PostgreSQL. Preserve local changes between connections (FR-027 to FR-030, FR-040, NFR-003, CON-002).
- Record cooking history and automatically calculate inventory deductions for user confirmation (FR-016, FR-032, BR-009). BR-015 remains a proposal.
- Use favourites, history and previous combinations for ranking and repetition control. Add optional advanced AI personalization while retaining the standard engine (FR-025, FR-026, FR-031, FR-041). BR-014 remains a proposal.

### 11.2 Retained requirements without a release date

Keep photos (FR-006) and optional preparation time and serving information for a later release. The former Profile tab is superseded by the three-tab decision. Revisit where to place account controls when designing V2. AI stretch features left out of V1 remain eligible for future releases.

| ID | Priority | Requirement |
| --- | --- | --- |
| FR-039 | Later | Allow preparation time and serving size to be saved, displayed, changed or omitted independently. |
| FR-038 | Later | **Proposed.** When a cook selects a different serving count, scale each ingredient by the ratio of requested to saved servings for that cooking event. Preserve the original recipe. |

## 12. Acceptance Criteria

These are specifications for future tests. Run V1 core scenarios on iOS and Android with one local profile and networking disabled. Use separate accounts for V2 isolation checks and reconnect for sync tests. Apply optional and proposed checks only when their features or rules are approved.

### 12.1 Core workflows and constraints

| ID | Scenario and expected result | Verifies |
| --- | --- | --- |
| AC-001 | **V2.** Register an account, sign out and attempt an invalid sign-in. Access is denied. Valid sign-in restores the account. Signing out again prevents access to personal screens. | FR-027, FR-028, NFR-003 |
| AC-002 | **V2.** Give two accounts distinct recipes, custom categories, inventory, defaults, preferences, favourites and history. Switch accounts on one device. Each sees only its own data and suggestions. Attempts to read or edit the other account’s records through the API fail and leave the owner’s data unchanged. Repeat without signing in. | FR-019, FR-029, NFR-003 |
| AC-003 | Save a named, categorized recipe with one measured ingredient and no optional fields. Reopen it from the list and check every value. Repeat with the name, category, ingredient or required quantity missing in turn. Each invalid save identifies the omission and leaves saved data intact. | FR-001, FR-002, NFR-004 |
| AC-004 | Edit a recipe’s name and amount. Add instructions, expand and collapse them, then reopen the recipe and verify the edits. The next comparison uses the new amount. Removing instructions leaves all required fields intact. | FR-003, FR-005, FR-007 |
| AC-005 | Delete a recipe that was the only match. It disappears from the collection and subsequent standard and random suggestions. No external recipe fills the gap. | FR-004, FR-019, BR-008 |
| AC-006 | Verify the three default categories on a fresh local profile. Create a custom category, assign a recipe, rename the category and filter by its new name. Only assigned recipes appear. Clear the filter, move the recipe to Base and delete the empty custom category. | FR-008, FR-009, FR-010, FR-011 |
| AC-007 | Add a name-only item, a count and a measured item. Update one and remove another. Restart offline. All edits, including removal, persist without sign-in. | FR-012, FR-013, NFR-002, CON-005 |
| AC-008 | With no explicit stock for salt or cumin, enable both as defaults. Inventory recommendations recognize both as present with unknown amounts. Disable cumin and request again. Only salt remains available by default. | FR-015, BR-003, BR-005 |
| AC-009 | With empty inventory and defaults off, save a rice dish and a carrot dish requiring only their named ingredients. Select rice and carrots. Deselect carrots and select them again. Get the rice dish and a meal containing both dishes without entering amounts. Quantities remain unverified. Repeat with unrelated saved stock, clear the selection and exit. Inventory is unchanged in both runs. | FR-017, FR-018, NFR-006, BR-005 |
| AC-010 | Save one eligible recipe in each of two categories. From Home, without typing, request a single dish filtered to one category. The matching recipe appears and the other does not. An empty collection returns no saved dishes. | FR-019, FR-020, NFR-006 |
| AC-011 | Request two categories whose dishes each require 150 g of rice. With 200 g available, each dish fits alone and the meal reports a 100 g shortfall. At 300 g the meal verifies if all other requirements are met. Repeat with equivalent values in a supported compatible unit. | FR-014, FR-022, FR-023, BR-002, BR-004, BR-006, BR-007 |
| AC-012 | For a recipe requiring flour by mass, test absent flour, flour by name only and flour recorded by volume without a supported conversion. The first is missing. The other two are present with unverified quantities. None verifies the recipe or invents a numeric shortfall. | FR-023, BR-003, BR-005, BR-007 |
| AC-013 | Request Base and Veggie Dish with one eligible recipe in each category and enough stock for both. A complete meal containing both appears. Remove all matching vegetable dishes and repeat. No partial combination is labelled complete. | FR-021, BR-001 |
| AC-014 | For dishes and meals, exercise Surprise Me with zero, one and several eligible choices. Expect a no-match result, the sole choice and a member of the eligible set respectively. With controlled random inputs, demonstrate that different eligible choices can be selected and excluded ones cannot. | FR-024, BR-008 |
| AC-015 | **V2.** Compare otherwise equivalent options. Favouriting one raises its rank. In separate trials, recently cooking one dish or repeating one combination lowers its rank against an equally eligible alternative. Compare combinations with equal individual dish histories to isolate the effect of cooking together. | FR-025, FR-026 |
| AC-016 | **V2.** Record a cooked dish and decline stock changes. Stock is unchanged. Record a meal using 100 g and 150 g of the same ingredient from 400 g. Verify stock stays at 400 g until confirmation. Confirm once and reopen the kitchen. Exactly 150 g remains. History shows the cooking time and groups the meal’s dishes together. Repeat with stock in a supported equivalent unit. | FR-014, FR-016, FR-032, BR-009, NFR-002 |
| AC-017 | Launch normally. The only bottom tabs, in order, are Home, My Kitchen and Recipes. Home is active. Switch to each tab and back. The visible screen and selected state follow each tap. | FR-033 |
| AC-018 | Launch offline with AI unavailable. Save and edit recipes, manage stock and request standard and random results using both sources. Restart offline and verify saved changes. With identical inputs both platforms return the same eligible set and ingredient states. Random picks may differ. | NFR-001, NFR-002, NFR-005, NFR-011 |
| AC-019 | Review the mobile configuration for React Native, Expo Router, strict TypeScript, Expo SQLite, Jest and React Native Testing Library. Run type checking, linting and tests. Verify no backend, sign-in or private credentials are required. Test business logic independently of the UI and SQLite as it is added. | CON-001, CON-003, CON-004, CON-005 |

### 12.2 Optional capabilities

| ID | Scenario and expected result | Verifies |
| --- | --- | --- |
| AC-020 | **Later.** Save a recipe without a photo, attach one and reopen the recipe. The photo is visible. Removing it preserves the other recipe details. | FR-006 |
| AC-021 | Request assisted entry, correct a populated field and save. The correction persists. Generate instructions and discard them, then repeat and accept them. Only the accepted instructions replace the stored text. | FR-034, FR-035 |
| AC-022 | Supply Explore with a valid new suggestion, one missing ingredient quantities, one in the wrong category and one violating the approved stock rules. Only the valid suggestion appears. Repeating the standard request still yields only saved recipes. | FR-036, FR-037, BR-010, FR-019 |

### 12.3 Proposed checks awaiting approval

| ID | Scenario and expected result | Verifies |
| --- | --- | --- |
| AC-023 | Measure touch areas on both platforms against NFR-007. Complete quick selection and read all four ingredient states using each platform’s screen reader. Verify the same states can be identified without colour. Run the first-use trial in NFR-009 with a matching recipe already saved. Record time, screen changes, assistance and success counts per platform. | NFR-007, NFR-008, NFR-009 |
| AC-024 | With 100 saved recipes, 50 inventory items and three requested categories, time 100 requests per platform from submission to visible results. Use the agreed device offline, disable AI and require at least 95 responses within 2 seconds on each platform. | NFR-010 |
| AC-025 | Request three categories. Each complete meal contains three distinct dishes, one per category. Attempting to delete an assigned category prompts reassignment and leaves recipes intact until reassignment succeeds. | BR-011 |
| AC-026 | Enable salt as a staple and record 2 g in inventory. For a recipe needing 5 g, inventory mode reports a 3 g shortage. Quick mode treats the default as present with unknown quantity and leaves the 2 g untouched. | BR-012 |
| AC-027 | Compare four otherwise matching dishes with verified, unknown, missing and insufficient stock respectively. Only the first two qualify for standard and random selection. The latter two show exclusion reasons. | BR-013 |
| AC-028 | **V2.** Compare two meals with equally recent dishes. Prefer the combination absent from the last five events. With combination history tied, prefer fewer recently cooked dishes, then more favourites. An event six places back has no effect. A sole eligible repeat remains available. | BR-014 |
| AC-029 | **V2.** Record a meal containing sufficient, unknown and short stock. The confirmation lists deductions only for sufficient items. Decline and verify history remains. Confirm in a separate trial and verify only listed amounts change. A quick result offers no deduction. | BR-015 |
| AC-030 | Match “ Rice ” with “rice”. Compare 0.3 kg with 300 g and 0.5 L with 500 mL. Both pairs verify exactly. A count of eggs cannot verify a mass of eggs. | BR-016 |
| AC-031 | **Later.** For a two-serving recipe using 100 g of rice, select four servings. Check and deduct 200 g after confirmation. Reopening the recipe still shows two servings and 100 g. | FR-038 |

### 12.4 Deferred checks

| ID | Scenario and expected result | Verifies |
| --- | --- | --- |
| AC-032 | **V2.** Change a preference, favourite a recipe and sign out. Sign back in and verify both persist. Unmark the favourite and verify the change persists. | FR-030, FR-031, NFR-002 |
| AC-033 | **V2.** Edit stock offline and restart. Reconnect and sync. Verify another device signed into the same account receives the edit, and another user does not. Confirm the backend uses FastAPI, PostgreSQL and Pytest. | FR-029, FR-040, NFR-003, CON-002, CON-003 |
| AC-034 | **V2.** Enable personalized AI suggestions with approved history. Verify ineligible dishes stay excluded. Disable AI or simulate an outage. Standard suggestions, history and confirmed deductions remain usable. | FR-041, NFR-005 |
| AC-035 | **Later.** Save and change preparation time and serving size, then remove each separately and reopen the recipe. Only the chosen field changes. | FR-039 |
