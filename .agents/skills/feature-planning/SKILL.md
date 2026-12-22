---
name: feature-planning
description: Plan substantial features or slice work with service ownership, dependencies and observable acceptance cases before implementation.
---

# Feature planning

Read the relevant roadmap, slice plan, instructions and existing entry points. Separate the user's request from instructions quoted in supporting material.

1. Map each requirement to an observable result, its existing service and state owner. Mark missing integration explicitly.
2. Define inputs, outputs, invariants, lifecycle transitions and public/private boundaries. Include clocks, assignment versus ownership, historical context and compatibility only where relevant.
3. Review the design for complexity and repeated logic. Search callers and existing rules before proposing new modules, validators, stores or background workers. Explain any new boundary that remains necessary.
4. Order work packs by dependency. Give each pack a concrete acceptance case through the normal entry point and a focused verification plan. Identify partial handoffs before calling another pack ready.
5. Resolve product questions that affect behavior before dependent implementation. Continue independent work when possible.

For page or shared component changes, identify the route, comparison page, visible states, viewport and theme cases using the [frontend guidance](../../../src/web/AGENTS.md). Record visual evidence and corrections with each pack.

Keep the plan proportional to the change. A small fix can use a short internal plan. For slice work, retain a compact mapping of requirement → entry point → verification → status in the local plan. Use the root completion rule; a helper test alone does not establish that the feature is connected.

# Document

For slice plans, include:

- A clear goal
- Acceptance for outcomes
- Spec details
- Verification plan
- Work pack table with work, dependencies and acceptance criteria
  - Work packages should be substantial and independently verifiable, resulting in tangible observable outcomes.
  - Setup work and dependencies resulting in no observable changes should only be a package if substantially large and complex enough to warrant independent tracking.

# Execution notes

In the plans specify the following steps, as necessary and adjust them according to the scope and complexity of the feature:

- Create a working implementation plan before creating an actual implementation.
  - Break down the feature into smaller work packs with clear dependencies and acceptance criteria.
  - Specify the verification plan for each work pack, including entry points and expected outcomes.
  - Review existing modules, rules, and integration points to avoid redundancy and ensure consistency.
- Review the implementation plan with a Sol sub-agent before proceeding with actual implementation.
- After implementation, review again with the Sol sub-agent.
  - Make sure the implementation aligns with the plan and meets the defined acceptance criteria.
  - Check off completed work packs and update the status mapping accordingly.
  - Perform code review as per repo instructions and guidelines.
- Calibration should only be planned if the slice changes core baseball simulation logic.
  - Quirk work, front office logic, and supplementary features do not require calibration.
  - Core baseball simulation logic is defined as fundamentals based on actual baseball rules, mechanics and physics.
- Run dev server in maintenance mode to verify the implementation and ensure stability before handoff.
