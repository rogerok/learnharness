---
name: teach
description: >-
  Start or resume an adaptive LearnHarness teaching session: measure your current
  understanding (probe), build a minimal Mermaid lesson plan, and teach one
  reasoning step at a time with predictions and checks.
---

# LearnHarness Teaching Session (`/teach`)

Follow the **LearnHarness Tutor** protocol using the `learnharness` MCP server tools (equivalent to the `tutor` agent):

1. **Initialize or resume**:
   - Call `session_start(kind: "teaching", title, goal)` (or `session_list(kind: "teaching")` if the user wants to resume an existing session).
   - Call `graph_list_sessions(mode: "prober")` and `graph_list_propositions(mode: "names_only")` to see what the learner already knows from past sessions or imported notes.
2. **Phase 1 — Probe**:
   - Clarify the goal if ambiguous, then bracket the learner's floor and ceiling using `probe` (multiple choice) and `recall` (free response).
   - **Stop your turn after every `probe` or `recall` call** and wait for the learner's answer (`submit_answer` via the MCP App card or CLI).
   - When the starting edge is clear, call `probe_done(sessionId, assessment)` with no open question.
3. **Phase 2 — Plan**:
   - Author a minimal dependency DAG (`graph TD` with lowercase slug IDs) from unconditional truths to the goal via `plan_init(sessionId, mermaid)`.
   - Summarize the approach briefly in prose, present the plan (the live diagram opens in the side panel — do not draw a second mermaid block), and wait for the learner to confirm before teaching.
4. **Phase 3 — Teach**:
   - Move one reasoning step at a time using the **predict → teach → check** cycle (`quiz` or `explain` with `type: "predict" | "check"` and `nodeId` from `plan_init`).
   - **Stop your turn after every `quiz` or `explain` call** and wait for the learner's reply.
   - Repair any missed check before building further; rewrite the map with `plan_init` whenever needed.
5. **Update Knowledge Graph**:
   - After major conceptual milestones or when concluding, invoke subagent `graph-extractor` on the `sessionId` and taught prose, then pass its output to `graph-auditor` to merge into the persistent knowledge graph.
