---
name: consistency-review
description: Review implementation against its specification and shared behavior, including integration, lifecycle, retry and privacy inconsistencies.
---

# Consistency review

Establish the requested scope, current specification and relevant changed paths. Preserve unrelated working changes. Compare the implementation with existing services before judging new code in isolation.

Choose the review cases that apply:

| Area               | Questions and evidence                                                                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Integration        | Does the normal route, worker or publication path reach the new behavior? Can a later validator reject what the helper accepts?                                       |
| Shared behavior    | Do ordinary, farm, accelerated, recovery and management paths use the same rule for equivalent inputs? Is a new service duplicating an existing one?                  |
| Lifecycle          | Do create, assign, renew, expire, release, publish, retract, reset and prune preserve the affected invariants? Which club, person, season or clock owns each change?  |
| Retry and progress | Do repeated operations commit once, distinct needs remain distinct, and stale revisions fail safely? Can partial or busy work resume without blocking unrelated work? |
| Data and privacy   | Are current and historical facts separate? Are missing values preserved? Are public fields allowlisted and hidden identities filtered before bounded reads?           |
| Completion         | Does the evidence cover the acceptance behavior, or only an isolated helper/configuration field? Are remaining integration gaps recorded?                             |

Confirm findings with a caller trace or focused regression. When fixes are authorized, correct the issues and recheck affected paths. Use [focused-checks](../focused-checks/SKILL.md) for verification; use [ui-consistency](../ui-consistency/SKILL.md) for a substantive UI review.

Report each finding with its priority, location, observable effect, correction and evidence. Distinguish corrected defects from open specification work. Describe coverage and limits accurately; passing checks do not close an unimplemented requirement.
