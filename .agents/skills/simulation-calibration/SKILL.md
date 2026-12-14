---
name: simulation-calibration
description: Run simulation calibration for requested comparisons, slice completion or cleanup, using controlled comparisons and the repository's baseball reference outcomes.
---

# Simulation calibration

Read [simulation guidance](../../../src/simulation/AGENTS.md) and the affected profile. Confirm that broader calibration is in the task scope; routine behavior fixes use focused checks.

1. Define the outcome measures, reference season, playing rules, candidate coefficients and acceptable tradeoffs before running comparisons.
2. Use the same fixtures and seeds for baseline and candidate profiles. Keep engine, rules, pacing and viewing-mode differences out of an equivalent-game comparison.
3. Check the candidate with fresh seeds. Inspect the relevant league-wide outcomes and boundary cases; a change to an average must not conceal a rule or scoring defect.
4. Record profile/version, reference, rules, seeds, metrics and observed effects in the relevant local plan or calibration artifact. Keep durable system explanations in the existing overview documents.
5. Review the resulting behavior with the required baseball expert. Apply compatibility rules and update outcome comments for changed coefficients.

Keep execution commands and permissions in [focused-checks](../focused-checks/SKILL.md). Use existing calibration tooling and simulation entry points; do not build another simulator for the comparison.
