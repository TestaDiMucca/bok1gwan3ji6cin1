# Source guidance

## Design and contracts

- Split routes, orchestration, persistence, domain rules and rendering by responsibility. Keep one-off logic near its caller; extract a boundary when it improves reasoning or testing.
- Resolve complexity findings by clarifying responsibilities and control flow.
- Model rules with explicit inputs, state transitions and observable outcomes. Keep calculation helpers stateless, deterministic and independently testable. Inject clocks, seeds and dependencies when needed.
- Use `async` for I/O and orchestration that waits. Keep pure calculations synchronous. Bound long work, keep transactions short, and make retryable updates safe to repeat.
- Use shared serializable TypeScript contracts between server and browser. Validate inputs at boundaries. Keep private engine and database representations local. Derive displayed outcomes from recorded server events.

## Layout and dependencies

Keep startup and composition at each layer's root. Use named feature folders and place tests beside the code they cover. Keep at most eight files directly in each directory under `src/`; group related modules when a folder grows. Avoid catch-all folders and one-file subdivisions.

| Location                                | Alias                             | Responsibility                                                                        |
| --------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------- |
| `server/`                               | `#server/*`                       | Startup and server features; route handlers and their tests under `routes/<feature>/` |
| `web/pages/`                            | `#pages/*`                        | Route-level composition                                                               |
| `web/components/`                       | `#components/*`                   | UI primitives and feature components                                                  |
| `web/copy/`                             | `#copy/*`                         | Language and feature message catalogs                                                 |
| `web/api/`, `web/hooks/`, `web/styles/` | `#api/*`, `#hooks/*`, `#styles/*` | HTTP clients, effects and state, browser styles                                       |
| `shared/models/`                        | `#models/*`                       | Shared serializable contracts                                                         |
| `shared/helpers/`                       | `#helpers/*`                      | Stateless helpers independent of baseball rules                                       |
| `simulation/`                           | `#simulation/*`                   | Game flow and domain modules under `decisions/`, `rules/`, `scoring/`, `models/`      |
| `data/`                                 | `#data/*`                         | Authored configuration and tuning defaults                                            |
| `fixtures/`                             | `#fixtures/*`                     | Repeatable test and demo inputs                                                       |

Keep feature types and helpers with their feature unless they are shared across layers. The browser depends on browser modules and shared contracts/helpers. The server composes simulation, data and fixtures. Pass inputs and tuning through simulation entry points; simulation must not depend on server routes or fixture data.

Use aliases across folders and relative imports within a folder. Import specific files. Omit `.ts`/`.tsx` on aliased imports and keep asset extensions such as `.css`. Define aliases in `package.json` under `imports`: `source` resolves development, browser builds and tests; default targets resolve the compiled Node server.

Keep reusable sampling and name generation in `shared/helpers/generation/`, with injected pools and seeded randomness. Default name pools belong in `data/generation/`. Baseball roster composition belongs in `server/seeding/`; setup and tests reuse the pure generators. Keep migrations and transactions separate from generation.
