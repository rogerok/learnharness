# LearnHarness for Google Antigravity

**An adaptive learning, deliberate practice, and persistent knowledge-graph plugin for Google Antigravity (App, CLI, and IDE).**

LearnHarness runs **natively inside unmodified Google Antigravity** using your Antigravity subscription — no external API keys, no custom model proxy, and no credential extraction.

## How It Works

- **Adaptive Teaching (`/teach` or `tutor` agent):**
  1. **Probe (`probe`, `recall`, `probe_done`):** Brackets what you can reliably reason from and where your understanding ends.
  2. **Plan (`plan_init`):** Builds a live Mermaid dependency DAG rendered in Antigravity App's side panel (`aux_pane`), tracking `visited`, `current`, and `upcoming` nodes automatically.
  3. **Teach (`quiz`, `explain`):** Moves one reasoning step at a time using a **predict → teach → check** cycle, with interactive cards supporting **Think out loud**, **Confidence** calibration, and collapsed understanding checks.
- **Deliberate Practice (`/practice` or `practitioner` agent):**
  - Poses committed problems (`problem`) across `recall`, `discrimination`, and `composition` modes with hidden `modelSolution` commitments, `R0`–`R5` hint-ladder nudges, honest verdicts (`conclude`), and fresh-surface retests.
- **Persistent Knowledge Graph (`/knowledge-graph`, `/import-notes`):**
  - Stores propositions, aliases, provenance, and joint-entailment reasoning chains in durable JSONL ledgers (`nodes.jsonl`, `chains.jsonl`, `sessions.jsonl`, `coverage.jsonl`) under `${PLUGIN_DATA}` (or `LH_DATA_DIR`).
  - Imports local Markdown, text, LaTeX, and PDF files (`notes_prepare_import`) via sequential digest-aware extraction (`graph-extractor` → `graph-auditor` → `graph_merge_findings`).
  - Renders an interactive **Knowledge Graph** explorer in Antigravity App's side panel and full-page Plugins view (`graph_view`).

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
