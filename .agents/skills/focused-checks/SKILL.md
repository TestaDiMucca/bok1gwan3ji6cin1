---
name: focused-checks
description: Select and run focused verification for changed behavior, using the repository launcher for types, lint, formatting, shell, unit and browser checks.
---

# Focused checks

Follow the check scope in the root instructions. Select evidence for the changed behavior and its callers, then execute it through the launcher below.

## Select checks

| Changed behavior         | Focused evidence                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Calculation or rule      | Deterministic fixtures at meaningful boundaries, including zero, missing data and eligibility where relevant                           |
| Mutation or lifecycle    | Normal service/route/worker integration; rollback, retry, multiple distinct needs, stale revisions and restart for affected operations |
| Shared execution paths   | Equivalent recorded inputs through the affected ordinary, farm, accelerated, recovery or management paths                              |
| Clock or background work | Injected clock, bounded steps, writer acknowledgements and progress by unrelated work                                                  |
| Query or response        | Field/identity privacy, historical context, bounded pages and relevant query plans; filter hidden data before profile loading          |
| UI flow                  | Browser checks through the real route, keyboard input, supported widths and loading/error/refresh behavior                             |
| Prose or script          | Formatting and link/example review; shell syntax or executable checks when script behavior changes                                     |

Include the required type, lint/complexity and formatting checks for changed code. Prefer regressions that fail for the observed defect. A helper-only or configuration-field test does not verify its integration. Keep fixtures valid under production rules; do not bypass a new guard to make an old fixture pass.

For UI checks, name the browser files and record the route, viewport, theme and visual evidence. Follow the [frontend route review](../../../src/web/AGENTS.md).

Run meaningful focused checks once they cover the final change. Broaden or repeat them when a new edit, failure or unresolved concern warrants it. Report the commands, results and material coverage limits accurately. Do not turn a small reversible edit into a broad test campaign.

## Execute checks

For focused checks with command approval enabled, use the local config workflow:

1. Write a repository-root `.test.env` with one `CHECK=<mode>` line, one `FILE=<repository-relative-path>` line per file, and an optional `FILTER=<test-name-filter>` line for `test` or `browser`. Supported modes are `types`, `lint`, `test`, `browser`, `format`, `prettier`, and `shell`. `types` takes no `FILE` entries. Use `format` to check formatting and `prettier` to apply formatting to the listed files. This file is allowed to be modified even if out of scope as it is a verification utility.
2. Keep the file declarative: do not use shell syntax, `export`, quoting, or command substitutions. The launcher parses the values as data and never sources the file. Do not include secrets.
3. Start exactly `bash <absolute repository root>/scripts/check.sh` with no arguments. Keep this command unchanged between checks so the reusable permission applies. Do not add CLI arguments, pipe answers, prefix environment assignments, or append other commands.
4. Wait for completion and report failures accurately. The launcher selects Node and the browser cache and prints the command it runs. Remove `.test.env` when it is no longer needed; it is local and ignored by Git.

If `.test.env` is absent, the launcher uses its interactive menu when a terminal is available. For CI and direct manual use, argument-based forms remain available but can require separate command approval. Use the absolute launcher path and prefix `["bash", "<absolute repository root>/scripts/check.sh"]` when requesting reusable permission. If a browser test cannot start its local server in the sandbox, rerun the same launcher invocation with the required escalation and explain the permission request. Do not use the launcher to bypass an approval decision.

Agents use the no-argument form unless that launcher fails and a retry requires an argument form. Keep Node and browser-cache setup inside the scripts.
