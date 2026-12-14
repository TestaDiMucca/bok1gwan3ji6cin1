---
name: test-design
description: Create or maintain tests that cover meaningful behavior with low overlap and reliable results.
---

# Test design

Use this workflow when you add, change, or review tests. Follow the repository's [writing standard](../../../docs/authoring.md) for test names and other prose.

1. Inspect existing tests for the behavior and its callers. Identify the distinct behavior each test protects before adding coverage.
2. Add a test only for a real coverage gap. Prefer a regression test for a defect or a test for an important contract, rule, or state change.
3. Choose the narrowest test level that proves the behavior. Test pure rules as units. Use route, storage, or workflow tests when the behavior depends on those boundaries.
4. Keep unit tests independent and deterministic. Use explicit fixtures and controlled random values or clocks. Avoid shared mutable state and order-dependent setup.
5. Mock external dependencies at the boundary when this isolates the logic under test. Do not mock the behavior under test. Keep integration tests realistic enough to exercise the boundary they claim to cover.
6. Cover normal behavior and relevant edge cases. Consider missing data, limits, invalid input, and state transitions when they apply. Use valid inputs that follow production rules.
7. Avoid low-value tests that only repeat a literal, verify trivial copying or matching, or prove basic language behavior. Remove tests that duplicate stronger coverage or protect behavior that no longer exists.
8. Review the test set after the change. Each test must have a clear purpose and detect a meaningful regression. Run focused checks with the [focused-checks workflow](../focused-checks/SKILL.md).

Do not add tests only to increase the test count. Keep the smallest set that gives useful, distinct evidence for the behavior.
