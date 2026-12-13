---
name: ui-consistency
description: Audit UI for design-system consistency. Flag spacing/typography drift, non-token colors, inconsistent primitives, and overlay clipping risks. Perform when creating new pages or substantial components (pages, dialogs, major layout changes).
---

# UI Consistency Audit

## What to check

1. Components
   - Buttons/inputs/dialogs/menus should use ui components, whether from library or custom implementations.
   - Icons should use lucide-react with consistent sizing.
2. Styling tokens
   - Prefer token classes (bg-background, bg-card, border-border, text-muted-foreground).
   - Avoid hard-coded colors unless necessary.
3. Spacing + layout
   - Use the approved spacing scale (2,3,4,6,8).
   - Avoid random padding/margin values.
4. Overlays
   - DropdownMenu/Popover/Tooltip must portal and not clip in scroll containers.
   - No layout shift when opening menus.
5. Patterns
   - Selection behavior consistent between table and tiles.
   - Kebab menu actions consistent everywhere.
6. Copy
   - Ensure copy is consistent in tone, style, and terminology across the UI.
   - Do not add explanatory text that is redundant or inconsistent with existing copy.
   - Avoid introducing new terminology that is not already established in the UI.
   - Maintain consistent capitalization and punctuation in all UI text.

## Output format

- Provide a checklist of findings grouped by:
  - P0: breaks usability (clipping, unreadable text, broken focus)
  - P1: inconsistent but functional
  - P2: polish
- For each finding: file path(s), what to change, and the recommended component/token to use.
- If the finding is styling and the mismatch is of high degree of confidence, apply the fix.

## Optional follow-up

If requested, apply fixes in small commits: (1) primitives, (2) layouts, (3) overlays.
