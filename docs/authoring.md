# Repository writing standard

## Language and scope

Use ASD-STE100 Simplified Technical English for all new or revised repository prose. This includes documentation, plans, instructions, skills, comments, docstrings, interface copy, test descriptions and command help. Apply the same style to commit messages.

Use short sentences, familiar words and direct verbs. Give one instruction per sentence where practical. Use one term for one concept. State the actor, condition and result when they are needed. Keep technical names, identifiers and baseball terms accurate. Preserve exact external quotations and machine-required syntax.

Edit the prose needed for the task. Do not rewrite unrelated existing text to apply this standard. Formatting checks do not prove language compliance; review the meaning and wording.

## Placement and maintenance

- Keep the main README limited to project overview and first setup. Put detailed guidance in the relevant document.
- Keep `docs/` as concise, high-level explanations of the current system. Use local slice plans for work progress, acceptance evidence and review findings; do not turn overview documents into work logs or changelogs.
- Organize each overview around the reader's questions and the lasting responsibilities of the system. Describe rules, boundaries and outcomes that remain useful as the implementation changes.
- Do not append notes for each patch, profile or release to an overview. Integrate important behavior into the section that owns the topic. Remove obsolete details when the behavior changes. Keep implementation details in code or link to a focused reference.
- Mention a version only when the reader needs it to distinguish supported behavior or compatibility. Keep historical comparisons and dated evidence in records dedicated to that purpose.
- State requirements in one authoritative instruction or contract. Link to it from skills and other documents instead of copying it. Skills describe procedures; plans describe feature scope and acceptance.
- Check the implementation before describing its behavior. Separate implemented behavior, intended behavior and open work. Keep links and examples valid.

## Comments for tuning and constants

Add a brief outcome-oriented comment for each new or changed behavioral tuning field or non-obvious constant. Include coefficients, probabilities, thresholds, weights, caps, limits and delays whose meaning is not clear from their name and type. Use the style in [player quirks](../src/shared/models/player-quirks.ts): say what the value changes in the game or application.

Explain the affected behavior and the direction of the effect when useful. State units and the meaning of zero, absence or a limit when these are not obvious. Include the tradeoff or reason for a bound when it affects a tuning decision. Read the consuming calculation before making a claim about its effect.

```ts
const tuning = {
  // Require this many healthy club games before an underuse move. Higher values delay moves.
  minimumOpportunityGames: 20,
  // Raise bid aggressiveness for Big spender and lower it for Stingy.
  spendingShift: 0.2,
  // Cap each annual salary at this share of the applicable club budget while Stingy is active.
  stingyAnnualSalaryLimit: 0.1,
};
```

Put shared field semantics on the tuning type or base definition. A profile override should explain a distinct reason or effect; it need not repeat the shared comment. A group comment can cover a uniform weight table when a linked catalog defines each entry's effect. Explain exceptions, such as a zero weight that disables selection, beside the value.

Keep comments beside the declaration. Use `/** ... */` for public type properties when useful and `//` for short value or catalog comments. Explain intent, constraints or outcomes rather than repeating the name, numeric literal or arithmetic. Keep comments correct when values or consumers change. Do not claim a calibrated result without supporting evidence.

## Verification

Review changed prose for consistent terms, accurate behavior, valid links and concise wording. Check that tuning comments let a reader predict the intended effect of a change. Use [repository-documentation](../.agents/skills/repository-documentation/SKILL.md) for this review and the focused check launcher for formatting. A prose-only change does not require simulation or browser tests.
