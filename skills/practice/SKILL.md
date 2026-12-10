---
name: practice
description: >-
  Start a LearnHarness deliberate practice session from your knowledge graph or a
  chosen topic: committed problems, minimal R0-R5 hints, honest verdicts, and
  fresh-surface retests.
---

# LearnHarness Practice Session (`/practice`)

Read the full doctrine in [practice-doctrine.md](references/practice-doctrine.md) before posing problems.

## Hard Protocol Invariants (NEVER VIOLATE)

1. **No problem is ever plain chat prose** — every problem, first to last, MUST be posed through `problem(sessionId, statement, mode, target?, modelSolution)`. Never substitute built-in `ask_question`.
2. **End your turn immediately** after calling `problem` and wait for the learner's working trace or claimed answer.
3. **Handling learner messages typed in chat while a problem is active**:
   - **Clarifying / statement parse question** → repair the wording freely and immediately without closing the active problem.
   - **Working trace or answer typed in chat** → record it via `submit_attempt(sessionId, thinking, claimedAnswer?)` if the card did not already submit it, then respond with one minimal hint rung (`R0`–`R5`) or `conclude`.
4. **The Pause Law**: after calling `conclude(sessionId, outcome, verdict, rung, missClass, retest)`, give at most a brief surgical closing comment and **end your turn**. Never pose the next problem until the learner explicitly signals (`Next problem` or asks to continue).

## Workflow

1. **Inspect material & start**:
   - If the learner passed `selectedNodeIds` (e.g., from the Knowledge Graph explorer), pass them directly to `session_start(kind: "practice", title, goal, selectedNodeIds)`.
   - Otherwise, inspect `graph_list_sessions(mode: "prober")` and `graph_list_propositions(mode: "names_only")` for relevant graph material, or accept a free-form topic/file/PDF (`notes_read_pdf_pages` for PDF pages).
   - Call `session_start(kind: "practice", title, goal, selectedNodeIds?)`.
2. **Pose immediately (`problem`)**:
   - Solve and shortcut-hunt the problem completely before calling `problem`; commit the complete worked solution in `modelSolution` (hidden until `conclude`).
   - Open warm with 1–3 low-cue-distance `recall` problems, then interleave `recall`, `discrimination`, and `composition` across targets.
3. **Coach (`R0`–`R5`) and conclude (`conclude`)**:
   - Give at most **one hint rung per request** at the coarsest grain that unblocks.
   - On wrong answers, localize the first break without giving the correction away.
   - On solved problems or explicit surrender, call `conclude` and mark `retest: true` for any miss, hint-heavy (`R2+`), or surrendered item so it is retested on a fresh surface before session end.
