---
name: import-notes
description: >-
  Import a local Markdown, text, LaTeX, or PDF notes file into the persistent
  LearnHarness knowledge graph using chunked extraction and identity auditing.
---

# Import Notes & PDFs into Knowledge Graph (`/import-notes`)

Use this workflow when the user asks to import notes, lecture slides, or a PDF file into the LearnHarness knowledge graph:

1. **Prepare & chunk**:
   - Call `notes_prepare_import(filePath)` with the path provided by the user (supports `.md`, `.txt`, `.markdown`, `.rst`, `.org`, `.adoc`, `.tex`, `.pdf` up to 25 MiB).
   - This registers the deterministic `sourceId` (`src_...`), converts PDF pages to Markdown, and returns `{ sourceId, filePath, chunks, existingDigest, notice }`.
2. **Sequential per-chunk extraction & auditing**:
   - Process `chunks` **strictly in order** (`1` to `N`) so each chunk builds on the previous chunk's merged graph:
     1. Invoke subagent **`graph-extractor`** in **notes mode**, passing `sourceId`, `filePath`, the current `existingDigest` (refresh or carry forward `THE GRAPH SO FAR` across chunks using `graph_list_propositions(session: sourceId, mode: "full")` after chunk 1), and chunk `i/N` text.
     2. Invoke subagent **`graph-auditor`** with `{ sourceId, findings }` returned by the extractor. The auditor searches the graph (`graph_find_candidates`) and persists the merge via `graph_merge_findings`.
3. **Report & visualize**:
   - Summarize total propositions and reasoning chains added/linked, include any PDF notice (e.g., skipped image-only pages), and call `graph_view(sourceId)` so the learner can inspect the imported knowledge in the Knowledge Graph explorer.
