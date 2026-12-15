---
name: commit-from-staged
description: Generate a high-quality commit message from staged changes. If staged changes are mixed/unrelated, propose a split strategy before committing.
---

# Commit from Staged Changes

## Goal

Turn staged changes into a clean commit message (and commit), even when staging includes misc updates.

## Process

1. Inspect staged diff
   - Use `git diff --staged` and staged file list.
   - If nothing is currently staged when skill is invoked, assume we want to commit all changes and inspect the full diff.
   - No need for a review pass when committing: focus on summarizing the staged changes and creating the commit.
2. Categorize changes
   - Group by area or slice: UI components, pages, constants, backend, tests, tooling, docs.
3. Detect “mixed bag”
   - If changes are unrelated (e.g., UI refactor + random formatting + tooling tweak):
     - Propose a split into multiple commits.
     - Provide exact commands to unstage/restage by file or hunk.
     - Stop and wait for user direction OR proceed with best single commit if explicitly requested.
4. Write commit message
   - Use conventional-ish structure:
     - Subject: short imperative, include scope if helpful (e.g. `ui:`)
     - Body: bullets summarizing key changes in a concise manner
     - Notes: call out behavioral invariants (e.g. “no behavior changes”)
5. Commit
   - Run `git commit -m "<subject>" -m "<body bullets...>"` (or equivalent).
6. Post-commit
   - Summarize what was committed and what remains unstaged/uncommitted.

## Message style guidance

- Prefer factual summaries over vibes.
- Mention user-visible behavior changes only if they exist.
- If refactor-only: say “no functional change intended”.
