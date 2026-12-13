# Repository guidance

## Development principles

- Make the smallest change that fulfills the request and works through the feature's normal entry points. Reuse existing behavior, components, and tests where they fit. Keep unrelated refactors, formatting, dependencies, and features out of the change. Add focused coverage for the behavior that changed or a regression the current checks would miss.
- Model baseball rules as explicit inputs, state transitions, and observable outcomes. Keep rule and scoring functions small, deterministic, and independently testable. Pass in the seed, clock, or dependencies when a caller needs them. Keep calculation helpers stateless and make state ownership explicit.
- Split files, services, and UI components by responsibility. Keep route handlers, orchestration, persistence, game rules, and rendering in focused modules. Extract a boundary when it makes the code easier to reason about or test, and keep one-off logic near its caller.
- Use shared, serializable TypeScript models for the game snapshots and events exchanged by server and client. Validate data at boundaries, keep private engine and database representations local, and derive displayed baseball outcomes from the server's recorded events.
- Use `async` for I/O and orchestration that waits. Keep pure calculations synchronous. Keep database transactions short, batch long simulation runs to keep the server responsive, and make updates safe to retry where records could otherwise be duplicated.
- Send league runtime writes through the SQLite worker queue. Save ordered events, the matching cursor and snapshot, and any final result in the same transaction. Wait for committed finals before advancing the slate. Apply bounded backpressure if write acknowledgements lag.
- For adjustments and features, run focused type, lint, complexity, and test checks for the changed behavior. Reserve full checks, especially large simulation calibrations and comparisons, for slice wrap-up, cleanup, or an explicit request. Use deterministic fixtures for rules and scoring, integration tests for persistence and recovery, and browser tests for important user flows. Use an injected clock for automated pacing checks. Resolve complexity findings by clarifying responsibilities and control flow.
- Use the [roadmap](IMPLEMENTATION_PLAN.md) for project scope. When present, `.slice-plans/` holds local-only breakdowns and context for the current work. After a slice work package is complete, mark it complete with a ✅
- If a particular routine task takes a lot of time or repeats, suggest a way to automate or if a script can be made
- When creating adjustments to simulation logic that requires a new policy version, opt to extend the latest one if the latest one was created within the past 6 hours - since it is recent development assume it has not been released with committed data.

## Focused check commands

Read and use [focused-checks](.agents/skills/focused-checks/SKILL.md) for focused type, lint, Prettier, shell syntax, unit, and browser checks. For an approved stable command, write the requested check to the ignored root `.test.env`, then run `bash scripts/check.sh` with no arguments. Use one launcher run per check. Without `.test.env`, the script provides an interactive menu when a terminal is available. Argument forms are for people and CI; agents must use the no-argument launcher, unless it fails and needs re-trying.

For a reusable approval, invoke `bash` with the absolute path to `scripts/check.sh` and request the prefix `["bash", "<absolute repo path>/scripts/check.sh"]`. Keep Node and browser-cache setup inside the scripts. Do not prepend environment assignments, pipe answers, or add shell commands to the approved invocation. Browser tests may still need permission to start local servers. Use `npm run check` and full simulation calibration only for slice wrap-up, cleanup, or an explicit request.

## Source layout and imports

Keep startup and composition at each layer's root. Put feature code in named subfolders and keep tests beside the code they cover. Keep generic helpers stateless and independent of baseball rules. Keep authored data and tuning defaults separate from repeatable test and demo fixtures.

Keep at most eight files directly in each `src/` directory. When a folder grows, group related modules, their child components, and their tests in named subfolders by responsibility (for example, league statistics or game box scores). Keep tests beside the code they cover. Keep types and helpers with their feature unless they are shared across layers; shared contracts belong under `src/shared/models/` and domain-independent helpers under `src/shared/helpers/`. Avoid catch-all folders and one-file subdivisions.

| Location                                            | Alias                             | Responsibility                                                                                                                                             |
| --------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/server/`                                       | `#server/*`                       | Startup and app wiring. Put route handlers and their tests under `routes/<feature>/`. Keep server-side feature logic in named feature folders as it grows. |
| `src/web/pages/`                                    | `#pages/*`                        | Route-level screens that compose feature UI.                                                                                                               |
| `src/web/components/`                               | `#components/*`                   | UI pieces, grouped by feature when they belong to one.                                                                                                     |
| `src/web/copy/`                                     | `#copy/*`                         | UI message catalogs grouped by language and feature.                                                                                                       |
| `src/web/api/`, `src/web/hooks/`, `src/web/styles/` | `#api/*`, `#hooks/*`, `#styles/*` | HTTP clients, React state and effects, and browser styles.                                                                                                 |
| `src/shared/models/`                                | `#models/*`                       | Serializable contracts shared by the browser and server.                                                                                                   |
| `src/shared/helpers/`                               | `#helpers/*`                      | Domain-independent utilities such as seeded randomness.                                                                                                    |
| `src/simulation/`                                   | `#simulation/*`                   | Game orchestration and domain modules under `decisions/`, `rules/`, `scoring/`, and `models/`.                                                             |
| `src/data/`                                         | `#data/*`                         | Authored configuration and custom data, including simulation tuning profiles.                                                                              |
| `src/fixtures/`                                     | `#fixtures/*`                     | Stable test and demo inputs, including preset exhibition rosters.                                                                                          |

Use aliases when crossing folders and relative imports for files in the same folder. Import the specific file you need. Omit `.ts` and `.tsx` on aliased imports and include asset extensions such as `.css`. Define aliases in `package.json` under `imports`. The `source` condition resolves TypeScript for development, the browser build, and tests. The built Node server uses the default compiled targets.

Keep the browser dependent on browser modules and shared contracts or helpers. The server composes simulation, data, and fixtures. Keep the simulation independent of server routes and fixture data by passing inputs and tuning through its public entry points.

Keep reusable sampling and name generation under `src/shared/helpers/generation/` with injected pools and seeded randomness. Store default name pools under `src/data/generation/`. Keep baseball-specific roster composition under `src/server/seeding/` and reuse the pure generators from setup commands and tests. Keep database migrations and transactions separate from those generators.

## Frontend design

- Use the shared controls under `src/web/components/ui/` for filters and common form inputs. Use Radix UI primitives through these wrappers for menus and tooltips, and use the existing `TabBlock` for tabs. Extend those components and their token styles before adding another widget library or creating a feature-specific version. Place a page’s inline filter bar immediately below its title and keep the focused control mounted while data reloads. [Radix UI Primitives](https://www.radix-ui.com/primitives)

- Compose pages from focused feature components and place reusable UI primitives under `src/web/components/` once they have multiple consumers. Keep API calls in clients and subscriptions, timers, or other effects in hooks. Give components typed props and render the server's recorded state as the source of truth.
- Use semantic HTML and existing accessible library primitives where they fit. For complex controls such as dialogs, menus, or toasts, prefer a maintained accessible library that works with the project's shared styles. Reuse color, typography, spacing, and focus styles. Design for narrow screens and keyboards first, with local scrolling for wide data tables. [WAI modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
- Keep interface copy, accessible labels, and interpolated messages in the English catalogs under `src/web/copy/en/`. Pass complete messages to components and keep player names, team names, and domain codes in their data models. Use semantic CSS custom properties from `src/web/styles/tokens.css` for colors, typography, and shared spacing and radii. Keep component-specific geometry in the component's styles.
- Keep rendering responsive. Bound work per update, cancel stale requests and clean up timers and listeners. Run heavy computation on the server or in a Web Worker. Use CSS animations for visual movement and prefer transforms and opacity. Render the latest snapshot when catching up to live play, and keep the score and play outcomes readable with reduced motion enabled. [Animation performance](https://web.dev/articles/animations-and-performance) · [Reduced motion](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/%40media/prefers-reduced-motion)
- Put actionable errors and persistent status beside the affected control or content. Use deduplicated, nonblocking toasts for brief confirmations or background feedback with polite announcements. Keep important errors visible until resolved or dismissed. Use a modal for decisions that require a response before continuing, with managed focus, Escape handling where appropriate, and focus restoration after closing. Keep routine polling updates within the relevant view. [WAI alert pattern](https://www.w3.org/WAI/ARIA/apg/patterns/alert/) · [WAI modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
- Verify key flows with keyboard interaction and at narrow and wide widths. Give charts and field views descriptive labels and a readable text equivalent for essential information. Keep visual rendering separate from the rules and scoring that produce the data.
- Keep the site navigation distinct from league navigation. Put the current slate and season state on the league homepage, with dedicated destinations for detailed schedules, rosters, and stats. Add navigation links as destinations become usable. Reuse the league panels, active-link styles, and table patterns before adding feature-specific variants.
- Use `TabBlock` for in-page categories such as schedule windows and batting or pitching leaders. Keep its accessible labels, arrow-key navigation, and contained panels consistent across screens.
- Do not add descriptive text unless asked to
- Try to avoid layout shift
- Status updates (e.g. "Saved", "Deleted") should be done in toasts, and not inline
- For admin/management pages, it is not necessary to be responsive for mobile or tablet. Admin pages should support desktop browser primarily
- When creating pages or components check if there are existing versions, or layout components available, and re-use them where possible

## Baseball simulation modules

- Work with a baseball expert sub-agent on every change involving adding or modifying baseball rules, scoring, or simulation. Ask the expert to review the intended behavior and edge cases before implementation, then verify the resulting logic and tests before calling it complete.
- Give game flow, pitch selection and execution, batter decisions and contact, play resolution, and scoring distinct responsibilities. Game flow owns state and sequences the steps. Pitching produces a pitch, the batter module responds to it, play resolution determines what happens on the field, and scoring derives stats from the resulting events.
- Give each module a small typed input and output. Pass the relevant game context, player traits, tuning values, and seeded randomness explicitly. Keep calculations independent of storage, wall-clock time, and mutable global state so each module can be exercised through its public interface with fixed fixtures and controlled random draws. Use focused functions or classes as the responsibility warrants.
- Keep tunable probabilities, coefficients, and thresholds in named, typed profiles organized by simulation stage. Keep those profiles separate from baseball rules and player ratings. Let tests and calibration runs supply overrides without changing module code. Record the tuning profile for each started game so restoring it uses the same values after defaults change.
- Express club style through the composition and order of its lineup and rotation. Apply player ratings in the engine and keep the team tendency out of the pitch formulas once those player ratings reflect it. Record a baseline tuning profile and pin the playing rules on the season. Use player development and roster changes to evolve a club over time.
- Roll out compatible tuning profiles at game freeze so an existing season can adopt adjustments as its next games start. Freeze the selected values and behavior IDs with the game, keep omitted options on their legacy paths, and give new random decisions their own draw keys. Reserve engine revisions for incompatible changes to game flow or replay. See [simulation compatibility](docs/simulation.md#simulation-compatibility).
- Keep player timing multipliers in playback pacing. Multiply the configured base delay without consuming the simulation's random stream. Omitted timing fields use 1× for older rosters and frozen games. Cap ordinary pitch delays at 2×, including any adjustment for occupied bases.

## Baseball simulation calibration

- Tune simulation factors and weights to league-wide outcomes from the **2025 MLB regular season**. Check runs per game, strikeout and walk rates, home runs, and hit mix. Use **2019** as a separate reference for play before the universal designated hitter, particularly when evaluating leagues where pitchers bat.
- During slice wrap-up, cleanup, or a requested calibration, compare tuning changes with the same fixtures and seeds, then check the candidate profile with fresh seeds. Record the reference season, league rules, metrics, seeds, and observed effects when changing weights. Use the same simulation modules in live play, accelerated schedules, and calibration runs. Keep the rules and active profile consistent for equivalent games across viewing and scheduling modes.
- Use the [implementation plan](IMPLEMENTATION_PLAN.md) for the slice order and source references. Keep scoring, scheduling, and restart behavior covered as the simulation grows.

## Documentation

- Write documentation in ASD-STE100 Simplified Technical English standard.
- Main README should only be first-setup and project overview. Do not add docs or explanations there
- Do not treat files in docs/ as a work log with incremental updates and changelogs. These should be high-level overviews in basic, concise language
