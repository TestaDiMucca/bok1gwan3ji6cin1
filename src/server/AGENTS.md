# Server guidance

## Layout

- `app.ts` and `index.ts` compose and start the server.
- `baseball/` owns baseball services and league operations. `baseball/simulation/` owns game playback, exhibitions and simulation review tools. The simulation engine remains in `src/simulation/`.
- `world/` owns world storage coordination, generation, cities and civic activity.
- `application/` owns management operations and validation.
- `web/` owns HTTP routes and request logging.
- `infrastructure/` owns storage, worker communication and background jobs.

Use the `#server/` alias with the category in cross-folder imports. Keep relative imports within a feature.

## Runtime rules

- Send league runtime writes through the world's SQLite worker queue. Commit ordered events, the matching cursor and snapshot, and any final result in the same transaction.
- Wait for committed finals before advancing the slate. Apply bounded backpressure when write acknowledgements lag. Background work must yield so other work can advance.
- Keep route validation, orchestration and persistence distinct. Apply the shared domain rule at each entry point; avoid a second validator with different semantics.
- Keep frozen-game inputs and committed history stable. Validate revisions and ownership before mutations; record retry identities at the operation or individual-need boundary.
- Use explicit public response contracts. Filter hidden identities before pagination and profile loading. Keep private evidence and storage rows outside public responses.

Use the [logic-modules](../../.agents/skills/logic-modules/SKILL.md) and [consistency-review](../../.agents/skills/consistency-review/SKILL.md) workflows when their task scope applies. Existing feature contracts remain the source for eligibility, finance, history and visibility rules.
