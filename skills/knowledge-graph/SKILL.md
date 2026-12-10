---
name: knowledge-graph
description: >-
  Inspect, search, filter, or clean up your persistent LearnHarness knowledge graph
  of propositions, reasoning chains, and imported sources.
---

# Knowledge Graph Explorer (`/knowledge-graph`)

Use the `learnharness` MCP server tools to inspect and manage the persistent knowledge graph:

- **Open / search the graph**: Call `graph_view(query?, sourceId?)` to open the interactive **Knowledge Graph** panel in Antigravity App (or print a structured summary in CLI).
- **Inspect sources**: Call `graph_list_sessions(mode: "prober")` and `notes_list_sources()` to list teaching sessions and imported notes/PDFs.
- **Inspect propositions in a source**: Call `graph_list_propositions(session, mode: "full")`.
- **Clean up**:
  - Use `graph_delete_node(nodeId)` to remove an individual proposition (`n_...`) or reasoning chain (`arg_...`).
  - Use `graph_delete_source(sourceId, mode: "preserve-graph" | "delete-nodes")` only after confirming with the user which deletion mode they want.
