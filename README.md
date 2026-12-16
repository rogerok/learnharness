# LearnHarness for Google Antigravity

**An adaptive learning, deliberate practice, and persistent knowledge-graph plugin for Google Antigravity (App, CLI, and IDE).**

LearnHarness runs **natively inside unmodified Google Antigravity** using your Antigravity subscription — no external API keys, no custom model proxy, and no credential extraction.

## How It Works

- **Adaptive Teaching (`/teach` or `tutor` agent):**
  1. **Probe (`probe`, `recall`, `probe_done`):** Brackets what you can reliably reason from and where your understanding ends.
  2. **Plan (`plan_init`):** Builds a live Mermaid dependency DAG rendered in Antigravity App's side panel (`aux_pane`), tracking `visited`, `current`, and `upcoming` nodes automatically.
  3. **Teach (`quiz`, `explain`, `ask_user_question`):** Moves one reasoning step at a time using a **predict → teach → check** cycle, with interactive KaTeX/Markdown cards supporting **Think out loud**, **Confidence** calibration, keyboard shortcuts, and instant server-synced result cards.
- **Deliberate Practice (`/practice` or `practitioner` agent):**
  - Poses committed problems (`problem`) across `recall`, `discrimination`, and `composition` modes with hidden `modelSolution` commitments, `R0`–`R5` hint-ladder nudges, honest verdicts (`conclude`), and fresh-surface retests.
- **Cognitive Mastery Engine (`cognitive_due`, `cognitive_node_state`, `cognitive_record_evidence`, `cognitive_record_misconception`, `cognitive_calibration`):**
  - **BKT (Bayesian Knowledge Tracing):** Tracks per-proposition latent mastery probability $P(L_t)$ with format-aware guess/slip rates, hint-rung partial credit (`R0`–`R5`), and confidence modulation (lucky-guess damping & hypercorrection tightening).
  - **FSRS-5 Spaced Repetition:** Schedules per-concept reviews using the 19-weight power-law forgetting curve (stability, difficulty, retrievability) with anti-memorization surface tracking so each review uses a fresh problem surface.
  - **FIRe (Fractional Implicit Repetition):** Clean downstream solves automatically credit upstream prerequisite propositions across reasoning chains; structural misses surface suspected weak prerequisites.
  - **Misconceptions & Confidence Calibration:** Persists active/repaired/regressed misconceptions (`cognitive/misconceptions.jsonl`), tracks Brier score, ECE, overconfidence bias, and surfaces calibration alerts during teaching and practice.
- **Interactive Predict → Simulate Sandboxes (`simulate`, `sandbox_submit_prediction`):**
  - Renders zero-dependency, CSP-safe offline MCP App sandboxes directly in chat: `stepper` (step-by-step traces/derivations with diff-highlighted state variables & inline SVG), `parametric` (live range sliders + safe zero-eval math engine + reactive 2D SVG plots/bars/callouts), and `compare` (side-by-side Works-when / Breaks-when boundaries).
  - Supports an optional `prediction` gate that locks controls until the learner predicts and automatically updates BKT/FSRS-5/FIRe & confidence calibration when linked to graph propositions.
- **Quick Reading Unblocker (`/unblock`) & Real-Work Transfer (`/apply`):**
  - `/unblock` resolves a single confusing sentence, screenshot, or code snippet without starting a full lesson ceremony, using a 5-obstacle diagnostic matrix, open-book micro-check, and opt-in Knowledge Graph capture.
  - `/apply` guides Socratic knowledge transfer into real projects via one-question-per-turn *Seeing → Reflecting → Transferring → Expressing* and records `composition`-level cognitive evidence.
- **Persistent Knowledge Graph (`/knowledge-graph`, `/import-notes`):**
  - Stores propositions, aliases, provenance, and joint-entailment reasoning chains in durable JSONL ledgers (`nodes.jsonl`, `chains.jsonl`, `sessions.jsonl`, `coverage.jsonl`) under `${PLUGIN_DATA}` (or `LH_DATA_DIR`), tracking uncovered teaching steps automatically.
  - Imports local Markdown, text, LaTeX, and PDF files (`notes_prepare_import`, `notes_get_chunk`, `notes_read_pdf_pages`) via sequential digest-aware extraction (`graph-extractor` → `graph-auditor` → `graph_merge_findings`).
  - Renders an interactive **Knowledge Graph** explorer in Antigravity App's side panel and full-page Plugins view (`graph_view`) with pan/zoom/drag, clusters, source folders, and one-click practice launch.

## Installation

Prerequisites: Node.js 22+ and Google Antigravity (`agy` CLI / Antigravity App).

```bash
npm ci
npm run build
agy plugin validate --strict .
agy plugin install .
agy plugin list
```

After installing:
- In **Antigravity App**, invoke `/teach`, `/practice`, `/import-notes`, or `/knowledge-graph`, or open **Knowledge Graph** from the **Plugins** sidebar.
- In **Antigravity CLI**, run `agy --agent tutor`, `agy --agent practitioner`, or use `/teach` and `/practice` — every MCP tool includes plain-text fallbacks for CLI use.

## Updating / Reinstalling

Your sessions and knowledge graph live separately in `${PLUGIN_DATA}` (or `LH_DATA_DIR`), so updating or reinstalling the plugin preserves all saved data.

### Via `agy` CLI (recommended)

```bash
git pull
npm ci
npm run build
agy plugin validate --strict .
agy plugin uninstall learnharness
agy plugin install .
```

### Local development (symlink or manual sync)

If you develop locally and want `npm run build` to update the installed plugin immediately without reinstalling:

```bash
rm -rf ~/.gemini/config/plugins/learnharness
ln -s "$(pwd)" ~/.gemini/config/plugins/learnharness
```

Or sync into the existing installed copy:

```bash
rsync -a --delete ./ ~/.gemini/config/plugins/learnharness/
```

After updating, toggle **LearnHarness** off and back on in Antigravity **Customizations → Plugins** (or restart Antigravity) so the MCP server reloads `dist/mcp-server.mjs` and the updated UI cards.

## Terms of Service Compliance

This plugin is designed strictly around **Section 6 of the Google Antigravity Additional Terms of Service**:
- **No credential extraction:** Never reads, stores, or transmits Antigravity OAuth tokens or keychain data.
- **No raw model proxy:** Removes all external agent loops and provider adapters; Antigravity itself executes all model inference and subagents (`tutor`, `practitioner`, `graph-extractor`, `graph-auditor`) through official plugin extension mechanisms (`plugin.json`, `mcp_config.json`, `ui://` MCP Apps, `agents/`, `skills/`, `rules/`).
- **Local single-user data:** Session state and knowledge-graph ledgers stay locally in `${PLUGIN_DATA}` (or `LH_DATA_DIR`).

## Development & Tests

```bash
npm run typecheck
npm run lint
npm run build
npm test
```

## License

[AGPL-3.0-only](LICENSE)
