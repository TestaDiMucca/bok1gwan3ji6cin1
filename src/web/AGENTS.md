# Frontend guidance

## Composition and interaction

- Reuse existing pages, layouts and feature components before adding new ones. Compose pages from focused typed components. Shared primitives belong under `components/` once they have multiple consumers.
- Use controls from `components/ui/`. Use Radix primitives through those wrappers for menus and tooltips. For complex controls, prefer maintained accessible primitives with shared styles. Extend the shared controls and token styles before adding another widget library.
- Use `TabBlock` for in-page categories. Keep labels, arrow-key navigation and contained panels consistent. Use Lucide icons with consistent sizing.
- Keep API calls in clients and effects, subscriptions and timers in hooks. Render recorded server state as the source of truth.
- Use semantic HTML. Design public pages for keyboards and narrow screens, with local horizontal scrolling for wide tables. Management pages primarily support desktop; mobile/tablet layouts are not required.
- Place inline filters immediately below the title. Keep focused controls mounted during refresh. Avoid layout shift. Keep selection behavior consistent across tables and tiles, and use the existing kebab-menu patterns.
- Use `ControlRow` for labeled fields and adjacent actions. It aligns the controls at their bottom edges and wraps rows as space permits. Use `FilterBar` for compact filters.

## Copy, styles and feedback

- Keep complete English messages, accessible labels and interpolation in `copy/en/`. Keep names and domain codes in models.
- Do not place explanatory text inline with controls or sections. Put necessary explanations for confusing or nuanced settings in a keyboard accessible tooltip. Keep labels, values, errors and status messages visible.
- Use semantic CSS properties from `styles/tokens.css` for colors, typography, spacing and radii. Reuse shared focus styles. Keep component geometry local. Use existing spacing tokens and the approved 2, 3, 4, 6, 8 scale; avoid arbitrary colors and spacing.
- Show brief status such as Saved or Deleted in deduplicated nonblocking toasts with polite announcements. Keep actionable errors and persistent status beside the affected content; important errors remain until resolved or dismissed.
- Use a modal for decisions that require a response. Manage focus, Escape handling where appropriate, and focus restoration. Portaled menus, popovers and tooltips must remain visible outside scrolling containers.
- Keep routine polling updates within the relevant view. Bound work per update, cancel stale requests, and clean up timers/listeners. Run heavy computation on the server or a Web Worker.
- Use CSS animations, with transforms and opacity for visual motion. When catching up to live play, render the latest snapshot. Keep scores and outcomes readable with reduced motion enabled.

## Navigation and verification

Keep site and league navigation distinct. Put the current slate and season state on the league home page. Use dedicated destinations for detailed schedules, rosters and statistics; add links when destinations are usable. Reuse league panels, active-link styles and tables.

Verify key flows with keyboard input and at narrow/wide public widths or desktop management widths. Give charts and fields descriptive labels and readable equivalents for essential information. Keep rendering separate from rules/scoring. Use [ui-consistency](../../.agents/skills/ui-consistency/SKILL.md) for new pages, substantial components and UI audits.

References: [Radix primitives](https://www.radix-ui.com/primitives), [modal dialogs](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/), [alerts](https://www.w3.org/WAI/ARIA/apg/patterns/alert/), [animation performance](https://web.dev/articles/animations-and-performance), [reduced motion](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/%40media/prefers-reduced-motion).
