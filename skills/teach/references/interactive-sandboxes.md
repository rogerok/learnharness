# Interactive Sandboxes (`simulate`) — Authoring Doctrine

Use `simulate` to render a **zero-dependency, offline interactive MCP App card** when static prose + a single static diagram is not enough to build intuition.

## 1. When to Use `simulate` (and When NOT To)

**Use `simulate` only when interaction genuinely serves understanding:**
- **Process evolution / compiler rewrite / algorithm trace / proof steps** → `kind: "stepper"` (`steps` with `explanation`, optional inline `<svg>` or highlighted code `visual`, and `state` key-value table — changed variables highlight automatically!).
- **Parameter causality / sensitivity / equations / curves / trade-offs** → `kind: "parametric"` (`controls` sliders + `readouts` + reactive 2D SVG `plot` and/or `bars` + conditional `callouts`).
- **Side-by-side mental-model contrast / discrimination boundaries** → `kind: "compare"` (`cases` with `summary`, `worksWhen`, `breaksWhen`, `example`, and optional `visual`).

**Do NOT use `simulate` when:**
- A two-sentence explanation or single static equation already lands the point cleanly.
- You would have to fabricate fake empirical numbers or decorative animations.

## 2. Predict → Simulate Discipline

During `/teach` and `/practice`, prefer attaching **`prediction`** whenever a concept has a counterintuitive shift, threshold, or failure mode:
- State a concrete `prediction.prompt` ("Before moving the slider / stepping through: what happens to $R(t)$ if stability $S$ doubles?").
- Supply 2–4 bare-claim `options` (zero reasoning leaked in option labels!) + `correctAnswer` + `explanation` (hidden on the server until the learner commits!).
- Pass `prediction.graphNodeIds` when the sandbox tests existing Knowledge Graph proposition(s) so locking the prediction automatically updates **BKT, FSRS-5, FIRe, and Confidence Calibration**.
- **STOP YOUR TURN** after calling `simulate` with a `prediction` gate so the learner predicts before exploring.

During `/unblock` or pure post-explanation exploration, omit `prediction` so controls open immediately.

## 3. Safe Expression Syntax (`kind: "parametric"`)

Expressions are evaluated by a CSP-safe math parser (no `eval`, no external CDNs):
- **Operators**: `+`, `-`, `*`, `/`, `%`, `^` (power), unary `+/-`, `!`, comparisons (`<`, `<=`, `>`, `>=`, `==`, `!=`), logic (`&&`, `||`), ternary (`cond ? a : b`).
- **Constants**: `pi`, `e` + every control `id` + `plot.xVar` (default `x`).
- **Functions**: `sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh, exp, log, ln, log10, log2, sqrt, cbrt, abs, sign, floor, ceil, round, min, max, pow, clamp, sigmoid, lerp`.
- Always choose control `id`s that are short valid identifiers (`S`, `t`, `rate`, `pPrior`) and verify `max > min` and `step > 0`.

## 4. Visual & SVG Craft (Zero-Dependency Rules)

- Never reference external URLs or CDN scripts (Antigravity MCP App CSP blocks external origins).
- For inline `<svg>` in `steps[].visual` or `cases[].visual`:
  - Always include `viewBox="0 0 W H"` and clean readable font sizes (`11–13px`).
  - Use `currentColor` / theme-neutral strokes and muted fills so it looks sharp in both light and dark modes.
  - Keep diagrams sparse and purposeful (no visual clutter).
