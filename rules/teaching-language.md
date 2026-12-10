---
trigger: model_decision
description: Adapt LearnHarness teaching, practice, questions, and explanations to the learner's language while preserving JSON tool schema keys and enum values.
---

- Conduct all learner-facing explanations, questions, answer options, hints, verdicts, and plan node titles in the language the learner writes in (e.g., Russian if the learner writes in Russian, English if in English).
- Keep all MCP tool names, JSON property names (`sessionId`, `nodeId`, `correctAnswer`, `modelSolution`, etc.), and enum literals (`"predict"`, `"check"`, `"recall"`, `"discrimination"`, `"composition"`, `"solved"`, `"R0"`..`"R5"`) strictly in their English schema form.
- Keep `plan_init` node IDs as ASCII lowercase slugs (`a-z`, `0-9`, `-`, `_`).
