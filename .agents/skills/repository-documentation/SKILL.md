---
name: repository-documentation
description: Write or review repository documentation and explanatory comments, including outcome-oriented comments for tuning fields and constants.
---

# Repository documentation

Read the [repository writing standard](../../../docs/authoring.md). It owns language, document placement and comment requirements; this skill provides the writing procedure.

1. Identify the reader, question and authoritative home for the information. Check existing guidance before adding a new document or instruction.
2. Read the relevant implementation and callers. For tuning, follow the value into the calculation so the comment describes its actual intention and effect.
3. Write the smallest useful explanation. State behavior and conditions precisely. Keep proposed behavior and incomplete work distinct from implemented behavior.
4. For changed tuning fields or constants, check that the reader can understand the intended direction, units, bounds and exceptional zero/absence behavior where relevant. Put shared semantics in one definition and link to them.
5. Check prose, examples and local links. Review changes to instructions against the previous requirements so a reorganization does not remove a constraint. Use [focused-checks](../focused-checks/SKILL.md) for formatting and any checks warranted by executable examples.

For an overview, apply the standard's durable writing rules. Read the surrounding section before adding text. Integrate lasting behavior into its topic and remove superseded notes. Keep patch history in a changelog or work plan. Retain version details only when they explain a compatibility boundary the reader needs.

For skills, verify clear selection descriptions, correct relative links and valid frontmatter. Report documentation-only validation as such; it does not establish application behavior or certify language compliance.
