---
name: practice
description: >-
  Start a LearnHarness deliberate practice session from your knowledge graph or a
  chosen topic: committed problems, minimal R0-R5 hints, honest verdicts, and
  fresh-surface retests.
---

# LearnHarness Practice Session (`/practice`)

Follow the **LearnHarness Practitioner** protocol using the `learnharness` MCP server tools:

1. **Inspect material & start**:
   - If the learner didn't pass specific graph proposition IDs, inspect `graph_list_sessions(mode: "prober")` and `graph_list_propositions(mode: "names_only")` to find relevant propositions, or accept the learner's free-form topic/problem.
   - Call `session_start(kind: "practice", title, goal, selectedNodeIds?)`.
2. **Pose immediately (`problem`)**:
   - Never write a practice problem as plain chat prose — always call `problem(sessionId, statement, mode, target?, modelSolution)`.
   - Solve and shortcut-hunt the problem completely before posing; commit the full worked solution in `modelSolution` (it stays hidden until `conclude`).
   - Start warm with 1–3 low-cue-distance `recall` problems, then interleave `recall`, `discrimination`, and `composition` across targets.
   - **End your turn immediately after calling `problem`** and wait for the learner's thinking or answer.
3. **Respond to thinking (`R0`–`R5`) or claimed answers**:
   - On working traces or stuck requests, give **one hint rung per request** (`R0` attention redirect → `R5` worked step) at the coarsest grain that unblocks.
   - On wrong answers, localize the first break without giving the correction away.
   - On solved problems or explicit surrender, call `conclude(sessionId, outcome, verdict, rung, missClass, retest)` — this reveals `modelSolution` verbatim.
4. **The Pause Law**:
   - After `conclude`, give at most a brief surgical closing comment and **end your turn**. Never pose the next problem until the learner explicitly signals (`Next problem` or asks to continue).
