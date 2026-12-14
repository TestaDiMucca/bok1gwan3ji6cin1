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

Keep the plan proportional to the change. A small fix can use a short internal plan. For slice work, retain a compact mapping of requirement → entry point → verification → status in the local plan. Use the root completion rule; a helper test alone does not establish that the feature is connected.
