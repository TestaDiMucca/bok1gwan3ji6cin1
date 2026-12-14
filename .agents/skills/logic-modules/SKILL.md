---
name: logic-modules
description: Implement or change domain and lifecycle logic with explicit state ownership and shared rules across its entry points.
---

# Logic modules

Use the [source design rules](../../../src/AGENTS.md) and applicable scoped instructions. This workflow applies to domain behavior, not routine prose or style edits.

1. Trace the normal call path and the other callers of the affected rule. Identify calculation, state ownership, orchestration, persistence and boundary validation.
2. Specify the small input/output contract and the invariants that callers must preserve. Distinguish values with different meanings, such as employer/assignment, natural/played position, zero/missing, or current/historical data.
3. Reuse the authoritative calculation or validator. Keep adapters limited to context and representation. Add an abstraction only when a real responsibility or consumer needs it.
4. Implement pure calculations separately from effects. For stateful work, define the transaction, operation/need identity, revision guards, safe boundaries and bounded progress. Check that two different needs cannot reuse one retry key.
5. Trace the result through the normal entry point. Check applicable retry, recovery, phase-change and alternate-mode behavior with the [focused-checks workflow](../focused-checks/SKILL.md).

For tuning or constant changes, use the [comment standard](../../../docs/authoring.md#comments-for-tuning-and-constants). Explain any remaining integration or compatibility gap in the result. Do not add a second engine or ledger to make one caller work.
