# Project Guidelines

recipeGetter is a mobile-first cooking assistant for everyday household users.
See [the SRS](docs/requirements.md) for the approved release scope, proposed
rules and open decisions.

## Release Scope

- V1 includes manual recipe management with optional instructions, default
  and custom categories, and persistent inventory with optional quantities
  and configurable pantry staples.
- Quick selection must leave inventory unchanged. Recommend saved dishes
  and complete meals for selected categories, including Surprise Me. Check
  combined needs, convert compatible units and distinguish missing items,
  shortfalls and unknown quantities.
- Build only the requested milestone. The SRS describes future behaviour
  as well as the current scope.

## Software Engineering Principles

- Follow SOLID, DRY, KISS and YAGNI.
- Maintain separation of concerns.
- Prioritize readability and maintainability.
- Keep functions focused and independently testable.
- Avoid unnecessary abstractions and dependencies.

## Architecture

- Build the native iOS and Android app with React Native, Expo, Expo Router
  and TypeScript in strict mode. Use the Node version in `.nvmrc`.
- V1 is offline-first with one local profile. Use Expo SQLite for persistent
  data. Do not require a backend, account, authentication or cloud sync.
- Keep only routes and layouts in `src/app`. Share UI in `src/components`
  and design tokens in `src/theme`.
- Keep business rules in `src/domain`, SQLite setup in `src/database` and
  persistence operations in `src/repositories`. Use `src/types` and
  `src/utils` for shared types and helpers. Keep tests in `tests`.
- Keep business logic independent of UI and database logic.
- Core functionality must work without external AI services. AI integration
  is a V1 stretch goal and must never block offline workflows.
- Reserve Python with FastAPI, PostgreSQL, authentication, cloud sync,
  cooking history, automatic deductions and advanced AI personalization for V2.

## Development Workflow

- Explain the implementation plan before making changes.
- Work on one feature at a time.
- Do not implement unrelated features.
- Do not commit or push without explicit permission.
- Explain important technical decisions and trade-offs.
- Allow me to review changes before proceeding.

## Testing

- Write unit tests for business logic.
- Include boundary cases and invalid inputs.
- Use Pytest for backend testing when the V2 backend is introduced.
- Use Jest and React Native Testing Library for mobile testing.
- Run `npm run typecheck`, `npm run lint` and `npm test` for mobile changes.
- Run relevant tests after implementation.
- Never claim tests passed without running them.

## Security

- Never hardcode API keys or credentials.
- Use environment variables for configuration. Never bundle private service
  credentials in the mobile client.
- Validate all user inputs.

## UI/UX

- Mobile-first responsive design.
- Use three bottom tabs in order, Home, My Kitchen and Recipes.
- Minimal, clean and intuitive interface.
- Large accessible touch targets.
- Minimize typing and unnecessary interactions.
- Prioritize non-technical users.

## Learning Objectives

- Treat me as a software engineering student.
- Explain important concepts and design patterns when used.
- Help me understand generated code.
- Identify potential improvements without overengineering.
