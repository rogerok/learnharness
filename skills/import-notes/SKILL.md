---
name: import-notes
description: >-
  Import a local Markdown, text, LaTeX, or PDF notes file into the persistent
  LearnHarness knowledge graph using chunked extraction and identity auditing.
---

# Import Notes & PDFs into Knowledge Graph (`/import-notes`)

Use this workflow when the user asks to import notes, lecture slides, or a PDF file into the LearnHarness knowledge graph:

1. **Prepare & cache chunks**:
   - Call `notes_prepare_import(filePath)` with the path provided by the user (supports `.md`, `.txt`, `.markdown`, `.rst`, `.org`, `.adoc`, `.tex`, `.pdf` up to 25 MiB).
   - This registers the deterministic `sourceId` (`src_...`), converts PDF pages to Markdown, caches all chunks on disk, and returns a compact manifest: `{ sourceId, filePath, totalChunks, chunkTokenCounts, firstChunk, existingDigest, notice }`.
2. **Sequential per-chunk extraction & auditing (`1..totalChunks`)**:
   - Process chunks **strictly in order** (`i = 1` to `totalChunks`) so each chunk sees the propositions and chains merged by earlier chunks:
     - For `i = 1`: use `firstChunk.text` and `existingDigest` from `notes_prepare_import`.
     - For `i = 2..totalChunks`: call `notes_get_chunk(sourceId, chunkIndex: i)` — it returns `{ sourceId, index, total, text, existingDigest }` with a freshly rebuilt `THE GRAPH SO FAR` digest from the updated graph.
     - For each chunk `i`:
       1. Invoke subagent **`graph-extractor`** in **notes mode**, passing `sourceId`, `filePath`, `existingDigest`, and chunk `i / totalChunks` text.
       2. Invoke subagent **`graph-auditor`** with `{ sourceId, findings }` returned by the extractor. The auditor searches the graph (`graph_find_candidates`) and persists the merge via `graph_merge_findings`.
3. **Report & visualize**:
   - Summarize total propositions and reasoning chains added/linked, include any PDF notice (e.g., skipped image-only pages), and call `graph_view(sourceId)` so the learner can inspect the imported knowledge in the Knowledge Graph explorer.
