---
name: ui-consistency
description: Review new pages, substantial UI components or requested UI audits for shared design patterns, interaction, accessibility and permissions.
---

# UI Consistency Audit

Read [frontend guidance](../../../src/web/AGENTS.md), the relevant existing page and its shared components/styles. That guidance owns design requirements; compare the change with it rather than creating a second set of controls or tokens.

1. Trace the user flow through its real route and actions. Check navigation, selection consistency, role permissions and server response boundaries.
2. Compare controls, icons, typography, colors, spacing, overlays and copy with existing consumers. Check consistent terminology, capitalization and punctuation without adding redundant explanation.
3. Open the direct route and its parent navigation. Compare rendered layouts in both color modes. Inspect section gaps, padding, typography and contrast. Inspect loading, empty, error, saved and refreshed states. Confirm that focus and controls remain stable, wide content scrolls locally, and portaled overlays remain visible.
4. Exercise keyboard operation, tabs, modal focus/close/restore and supported viewport widths. Check that stale requests and background refresh do not replace the user's selection or expose management controls to spectators.
5. Apply high-confidence styling corrections within scope. Verify important changed flows with [focused-checks](../focused-checks/SKILL.md).

- For example: usage of shared buttons, form fields, or modals should follow the established patterns in the design system. Padding applied. No unstyled elements should be introduced. Padding around new sections added, as consistent with nearby sections, if any.

6. No explanatory text or guidance should be added to the UI unless it is part of the established design system patterns. If it is added, it should use a hoverable information component or tooltip consistent with the design system.
7. Text in spectator pages should be in-universe: no mentions of versions, mechanics, public/private features, or out-of-universe concepts.

## Output format

- Provide a checklist of findings grouped by:
  - P0: breaks usability (clipping, unreadable text, broken focus)
  - P1: inconsistent but functional
  - P2: polish
- For each finding: file path(s), observable effect, what to change, and the recommended shared component/token.
- If the finding is styling and the mismatch is of high degree of confidence, apply the fix.

## Optional follow-up

If commits are requested, use [commit-from-staged](../commit-staged/SKILL.md). UI changes can be grouped by primitives, layouts and overlays when those groups form useful commits.
