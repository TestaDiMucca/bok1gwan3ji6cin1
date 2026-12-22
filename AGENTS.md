# Repository guidance

## Required practices

- Make the smallest change that meets the request through the normal entry points. Reuse existing behavior, components and tests. Preserve unrelated work; keep unrelated refactors, formatting, dependencies and features out of the change.
- Identify the owner of each rule and state transition. Keep one authoritative implementation of shared behavior. Review the proposed boundaries for complexity and repeated logic before implementation.
- For changes to baseball rules, scoring or simulation, read [simulation guidance](src/simulation/AGENTS.md) even when the change is outside that folder. Consult a baseball expert sub-agent before implementation and have the expert review the resulting logic and tests.
- Run focused type, lint, complexity and behavior checks for adjustments and features. Use the [focused-checks skill](.agents/skills/focused-checks/SKILL.md). Full checks, `npm run check`, and broad simulation comparisons are for slice completion, cleanup or an explicit request.
- Name tests that run full games, storage workflows or application workflows `*.integration.test.ts`. Keep focused rule tests in `*.test.ts`. Run `npm test` for unit tests and `npm run test:integration` for integration tests. The full check runs both.
- Follow the [writing standard](docs/authoring.md) for all new or revised repository prose, including comments, interface copy, plans, instructions and skills. Read its tuning-comment rules when adding or changing constants or policy fields.
- Use [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) for scope and `.slice-plans/` for local work packs and acceptance evidence. Mark a pack ✅ only when its acceptance behavior works through the normal entry point and focused checks support it. Record partial work and remaining gaps explicitly.
- Edits to database schema must include a review that makes sure proper migrations are included.
- When work includes a migration, start the dev server as part of verification. Use an isolated data directory to avoid changing the working world. Check startup logs for migration and SQL errors, then stop the server.
- If a routine task is slow or repeated, suggest a suitable script or automation.

Project uses node 24; make sure this is selected in nvm before attempting to run and fail.

## Guidance and workflow selection

Read only the skills and references needed for the task. A small edit does not require every workflow. Existing user authorization and scope still apply.

| Task                                                            | Guidance                                                                                        |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Source code                                                     | [Layout, imports and shared design rules](src/AGENTS.md), plus the scoped instructions below it |
| Feature or slice planning                                       | [feature-planning](.agents/skills/feature-planning/SKILL.md)                                    |
| Domain or lifecycle logic                                       | [logic-modules](.agents/skills/logic-modules/SKILL.md)                                          |
| Creating or maintaining tests                                   | [test-design](.agents/skills/test-design/SKILL.md)                                              |
| Implementation or specification review                          | [consistency-review](.agents/skills/consistency-review/SKILL.md)                                |
| Check selection and execution                                   | [focused-checks](.agents/skills/focused-checks/SKILL.md)                                        |
| New pages, substantial UI or a UI audit                         | [ui-consistency](.agents/skills/ui-consistency/SKILL.md)                                        |
| Calibration within requested, slice-completion or cleanup scope | [simulation-calibration](.agents/skills/simulation-calibration/SKILL.md)                        |
| Documentation, comments or explanatory prose                    | [repository-documentation](.agents/skills/repository-documentation/SKILL.md)                    |
| Requested commits                                               | [commit-from-staged](.agents/skills/commit-staged/SKILL.md)                                     |

Keep permanent requirements in instructions or their linked standards. Skills describe how to perform and verify work; they must link to those requirements instead of copying them.
