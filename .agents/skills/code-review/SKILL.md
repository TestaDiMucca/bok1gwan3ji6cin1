---
name: code-review
description: Review code changes for correctness, reuse, architecture, performance, and maintainability. Use when asked to review code or assess a patch against repository standards and its specification.
---

# Code review

Read the applicable [repository guidance](../../../AGENTS.md), [source rules](../../../src/AGENTS.md), and [writing standard](../../../docs/authoring.md). Read scoped instructions for the changed files. Establish the requested behavior and inspect the diff and relevant callers. Preserve unrelated changes.

## Review criteria

- **Correctness and scope** — Trace the normal entry point and relevant edge cases. Compare behavior with the specification. Check state changes, validation, permissions, and failure handling where applicable.
- **Reuse** — Search for existing helpers, rules, and components before recommending new ones. Keep shared behavior in one authoritative place. Avoid abstractions without a clear consumer.
- **Clarity** — Prefer direct control flow and concise names. Flag unnecessary repetition or verbosity when it makes the code harder to maintain.
- **Architecture** — Keep modules focused on one responsibility. Look for files that combine unrelated rules, storage, and rendering. Suggest a specific boundary when a large file has multiple responsibilities.
- **Performance** — Check work in loops, repeated queries, unnecessary data loads, and blocking work on request paths. Explain the likely cost and the inputs that expose it.
- **Constants** — Flag unexplained values that control behavior. Check that tuning constants state their units, effects, and relevant limits beside their definitions. Follow the [comment standard](../../../docs/authoring.md#comments-for-tuning-and-constants).
- **Frontend** — Compare changed views with existing screens. Check shared controls, layouts, style tokens, spacing, accessibility, and loading and error states. Identify the existing component or style to reuse.

## Report findings

Report actionable findings in order of impact. Give the file and line, the observable effect, and a specific correction. Verify each finding against callers or other available evidence. Separate confirmed defects from suggestions. If there are no findings, say so and state any material review limits.

Review only the requested scope. Apply fixes when requested or authorized. Follow [focused checks](../focused-checks/SKILL.md) when verification is requested or required by the applicable instructions.
