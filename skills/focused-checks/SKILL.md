---
name: focused-checks
description: Run focused type, lint, format, shell syntax, unit, and browser checks in the bok1gwan3ji6cin1 repository through its interactive launcher.
---

# Focused checks

Use this workflow when checking changes in the `bok1gwan3ji6cin1` repository. Follow the repository's `AGENTS.md` for which checks are appropriate. Reserve full suites and simulation calibrations for slice wrap-up, cleanup, or an explicit request.

For focused checks with command approval enabled, use the local config workflow:

1. Write a repository-root `.test.env` with one `CHECK=<mode>` line, one `FILE=<repository-relative-path>` line per file, and an optional `FILTER=<test-name-filter>` line for `test` or `browser`. Supported modes are `types`, `lint`, `test`, `browser`, `format`, `prettier`, and `shell`. `types` takes no `FILE` entries. Use `format` to check formatting and `prettier` to apply formatting to the listed files. This file is allowed to be modified even if out of scope as it is a verification utility.
2. Keep the file declarative: do not use shell syntax, `export`, quoting, or command substitutions. The launcher parses the values as data and never sources the file. Do not include secrets.
3. Start exactly `bash <absolute repository root>/scripts/check.sh` with no arguments. Keep this command unchanged between checks so the reusable permission applies. Do not add CLI arguments, pipe answers, prefix environment assignments, or append other commands.
4. Wait for completion and report failures accurately. The launcher selects Node and the browser cache and prints the command it runs. Remove `.test.env` when it is no longer needed; it is local and ignored by Git.

If `.test.env` is absent, the launcher uses its interactive menu when a terminal is available. For CI and direct manual use, argument-based forms remain available but can require separate command approval. Use the absolute launcher path and prefix `["bash", "<absolute repository root>/scripts/check.sh"]` when requesting reusable permission. If a browser test cannot start its local server in the sandbox, rerun the same launcher invocation with the required escalation and explain the permission request. Do not use the launcher to bypass an approval decision.
