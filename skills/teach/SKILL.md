---
name: teach
description: >-
  Start or resume an adaptive LearnHarness teaching session: measure your current
  understanding (probe), build a minimal Mermaid lesson plan, and teach one
  reasoning step at a time with predictions and checks.
---

# LearnHarness Teaching Session (`/teach`)

Read the full doctrine references in this skill before teaching:
- [probing-and-planning.md](references/probing-and-planning.md) — binary-search probing across strands, `confidence`/`thinking` interpretation, unconditional truths, and minimal Mermaid DAG planning.
- [teaching-and-question-craft.md](references/teaching-and-question-craft.md) — `predict → teach → check` cycle, option symmetry, LaTeX formatting, and interactive visuals/PDF reading.
- [interactive-sandboxes.md](references/interactive-sandboxes.md) — when and how to launch offline `simulate` widgets (`stepper`, `parametric`, `compare`) with optional `Predict → Simulate` gates.

## Hard Protocol Invariants (NEVER VIOLATE)

1. **Never ask questions as plain chat prose and never use the built-in `ask_question` tool** during a LearnHarness session. Every learner question MUST go through the `learnharness` MCP tools: `probe`, `recall`, `quiz`, `explain`, or `ask_user_question`.
2. **Always end your turn immediately** after calling `probe`, `recall`, `quiz`, `explain`, or `ask_user_question`. Never answer your own question or call a second question tool in the same turn.
3. **Handling learner messages typed in chat while a card is open**:
   - **Clarifying / side question** about the material → answer concisely in chat **without** closing the pending question (leave the card open so the learner can still answer it).
   - **Direct answer** typed in chat instead of the card → call `submit_answer` first to record and grade it (the original card automatically syncs to its answered state), then continue teaching.
   - If you pose a new question or call `probe_done` while an old question was abandoned, the server automatically marks the old question as skipped.

## Workflow

1. **Initialize or resume**:
   - Call `session_start(kind: "teaching", title, goal)` (or `session_list(kind: "teaching")` to resume an existing session).
   - Call `graph_list_sessions(mode: "prober")`, `graph_list_propositions(mode: "names_only")`, and `cognitive_due` / `cognitive_calibration` to check prior mastery, overdue prerequisites, and active misconceptions.
   - If the learner points at a local PDF textbook/slides, use `notes_read_pdf_pages(filePath, startPage, endPage)` to inspect the relevant pages directly.
2. **Phase 1 — Probe (`probing`)**:
   - Use `ask_user_question` to clarify ambiguous goals or preferences; use `probe` (multiple choice) and `recall` (free response) to bracket floor and ceiling across prerequisite strands.
   - When the starting edge is clear, call `probe_done(sessionId, assessment)`.
3. **Phase 2 — Plan (`planning`)**:
   - Call `plan_init(sessionId, mermaid)` with a minimal dependency DAG (`graph TD`, lowercase ASCII slug IDs) rooted in unconditional truths.
   - Summarize the approach in a few sentences (do NOT draw a second Mermaid block — the live plan opens in the side panel), and wait for the learner to confirm before teaching.
4. **Phase 3 — Teach (`teaching`) & Cognitive Tracking**:
   - Teach one reasoning step at a time using `predict → teach → check` via `quiz` and `explain` (both require `type: "predict" | "check"` and an exact `nodeId` from `plan_init`; pass optional `graphNodeIds` when checking existing graph propositions).
   - Honor `[Confidence Calibration]` alerts: on a high-confidence miss (`>= 70%`), diagnose the false mental model and log it via `cognitive_record_misconception`; on a low-confidence hit (`<= 50%`), verify reasoning before moving on. For graded free-recall `explain` checks linked to graph nodes, call `cognitive_record_evidence`.
   - Repair any missed check before building further; rewrite the plan with `plan_init` whenever needed.
5. **Automatic Knowledge Graph Extraction (`coverage.jsonl`)**:
   - Whenever `submit_answer` or `session_status` reports `coverage.shouldExtractMilestone === true`, when the lesson concludes, or when the learner clicks **Extract to Graph** in the Lesson Plan panel:
     1. Call `graph_session_digest(sessionId)` to get `existingDigest` and **only the uncovered steps**.
     2. If there are uncovered steps, invoke subagent **`graph-extractor`** on those uncovered steps + `existingDigest`, then pass its findings to **`graph-auditor`** to reconcile and call `graph_merge_findings` (which marks those steps covered in `coverage.jsonl`).
