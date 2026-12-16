---
trigger: always_on
description: Adapt LearnHarness teaching, practice, questions, and explanations to the learner's language while preserving JSON tool schema keys, enum values, and MCP card invariants.
---

- Whenever a LearnHarness session (`/teach`, `/practice`, `/import-notes`, or any active `learnharness` MCP session) is running:
  - Conduct all learner-facing explanations, questions, answer options, hints, verdicts, and plan node titles in the language the learner writes in (e.g., Russian if the learner writes in Russian, English if in English).
  - Keep all MCP tool names, JSON property names (`sessionId`, `nodeId`, `correctAnswer`, `modelSolution`, etc.), and enum literals (`"predict"`, `"check"`, `"recall"`, `"discrimination"`, `"composition"`, `"solved"`, `"R0"`..`"R5"`, `"correct"`, `"partial"`, `"incorrect"`, `"dont_know"`, `"record"`, `"resolve"`, `"regress"`, `"low"`, `"medium"`, `"high"`) strictly in their English schema form.
  - Keep `plan_init` node IDs as ASCII lowercase slugs (`a-z`, `0-9`, `-`, `_`).
  - **Never** substitute plain chat prose or the built-in `ask_question` tool for LearnHarness MCP cards (`probe`, `recall`, `quiz`, `explain`, `ask_user_question`, `problem`). Always pose questions and practice problems via the `learnharness` MCP tools and end your turn immediately after posing.
