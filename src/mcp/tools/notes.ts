import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getGraph } from "../../core/graph.ts";
import { buildSourceGraphDigest } from "../../core/session-coverage.ts";
import { placeImportedSource } from "../../core/source-organization.ts";
import { readAndPrepareNotesFile, readPdfPageRange } from "../../import/notes.ts";
import { writeFileAtomicSync } from "../../store/atomic-write.ts";
import type { McpServerContext } from "../context.ts";
import { healNumber } from "../heal.ts";

interface CachedImportChunks {
	sourceId: string;
	filePath: string;
	preparedAt: string;
	chunks: string[];
	notice?: string;
}

function isSafeSourceId(id: string): boolean {
	return /^[a-zA-Z0-9_-]+$/.test(id);
}

function importCachePath(dataRoot: string, sourceId: string): string {
	if (!isSafeSourceId(sourceId)) {
		throw new Error(`Invalid sourceId "${sourceId}"`);
	}
	return path.join(dataRoot, "imports", `${sourceId}.json`);
}

export function registerNotesTools(server: McpServer, ctx: McpServerContext): void {
	server.registerTool(
		"notes_prepare_import",
		{
			title: "Prepare Notes or PDF File for Knowledge Graph Import",
			description:
				"Validate a local notes file (.md, .txt, .rst, .org, .adoc, .tex, .pdf <= 25 MiB), convert PDF to Markdown if needed, " +
				"register the source in sources.json, cache token-bounded chunks on disk, and return a compact manifest with chunk 1 " +
				"and existingDigest. Fetch subsequent chunks sequentially via `notes_get_chunk`.",
			inputSchema: z.object({
				filePath: z.string().min(1).describe("Absolute or workspace-relative path to the local notes or PDF file."),
				chunkTokens: z
					.preprocess(healNumber, z.number().int().min(512).max(16384))
					.optional()
					.describe("Token budget per chunk (default 4096)."),
			}),
		},
		async ({ filePath, chunkTokens }) => {
			try {
				const prepared = await readAndPrepareNotesFile(filePath, { chunkTokens });
				const importedAt = new Date().toISOString();
				ctx.graphStore.upsertSource({
					id: prepared.sourceId,
					filePath: prepared.filePath,
					importedAt,
				});

				const org = ctx.sourceOrganizationStore.read();
				const relativeForOrg = prepared.filePath.replace(/^\/+/, "");
				const nextOrg = placeImportedSource(org, prepared.sourceId, relativeForOrg, () => ({
					id: `fld_${randomBytes(4).toString("hex")}`,
					createdAt: importedAt,
				}));
				if (nextOrg !== org) {
					ctx.sourceOrganizationStore.write(nextOrg);
				}

				const cacheFile = importCachePath(ctx.dataRoot, prepared.sourceId);
				fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
				const cached: CachedImportChunks = {
					sourceId: prepared.sourceId,
					filePath: prepared.filePath,
					preparedAt: importedAt,
					chunks: prepared.chunks,
					...(prepared.notice ? { notice: prepared.notice } : {}),
				};
				writeFileAtomicSync(cacheFile, JSON.stringify(cached, null, "\t") + "\n");

				const existingDigest = buildSourceGraphDigest(ctx.graphStore, prepared.sourceId);
				const chunkTokenCounts = prepared.chunks.map((c) => Math.max(1, Math.ceil(c.length / 4)));
				const firstChunk = {
					index: 1,
					total: prepared.chunks.length,
					text: prepared.chunks[0] ?? "",
				};
				const payload = {
					sourceId: prepared.sourceId,
					filePath: prepared.filePath,
					totalChunks: prepared.chunks.length,
					chunkTokenCounts,
					firstChunk,
					existingDigest,
					...(prepared.notice ? { notice: prepared.notice } : {}),
				};

				const nextHint =
					prepared.chunks.length > 1
						? `\nFetch chunks 2..${prepared.chunks.length} sequentially with notes_get_chunk(sourceId: "${prepared.sourceId}", chunkIndex: i) after merging each chunk.`
						: "";

				return {
					content: [
						{
							type: "text",
							text:
								`Prepared notes import for ${prepared.filePath} (sourceId: ${prepared.sourceId}, ${prepared.chunks.length} chunk(s)).` +
								(prepared.notice ? `\nNotice: ${prepared.notice}` : "") +
								nextHint +
								`\n\n${JSON.stringify(payload, null, 2)}`,
						},
					],
					structuredContent: payload,
				};
			} catch (err) {
				return {
					isError: true,
					content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
				};
			}
		},
	);

	server.registerTool(
		"notes_get_chunk",
		{
			title: "Get Next Prepared Notes Chunk with Fresh Graph Digest",
			description:
				"Read one 1-based chunk from a previously prepared notes/PDF import cache together with the freshly computed `existingDigest` " +
				"(reflecting propositions and chains merged from earlier chunks).",
			inputSchema: z.object({
				sourceId: z.string().min(1).describe("The sourceId returned by notes_prepare_import."),
				chunkIndex: z
					.preprocess(healNumber, z.number().int().min(1))
					.describe("1-based chunk index to fetch (1..totalChunks)."),
			}),
		},
		async ({ sourceId, chunkIndex }) => {
			try {
				const cacheFile = importCachePath(ctx.dataRoot, sourceId);
				if (!fs.existsSync(cacheFile)) {
					return {
						isError: true,
						content: [
							{
								type: "text",
								text: `No prepared chunk cache found for sourceId "${sourceId}". Call notes_prepare_import first.`,
							},
						],
					};
				}
				const cached = JSON.parse(fs.readFileSync(cacheFile, "utf-8")) as CachedImportChunks;
				const total = cached.chunks.length;
				if (chunkIndex < 1 || chunkIndex > total) {
					return {
						isError: true,
						content: [
							{
								type: "text",
								text: `chunkIndex ${chunkIndex} out of range (1..${total}) for sourceId "${sourceId}".`,
							},
						],
					};
				}
				const text = cached.chunks[chunkIndex - 1] ?? "";
				const existingDigest = buildSourceGraphDigest(ctx.graphStore, sourceId);
				const payload = {
					sourceId,
					index: chunkIndex,
					total,
					text,
					existingDigest,
				};
				return {
					content: [
						{
							type: "text",
							text:
								`Chunk ${chunkIndex}/${total} for ${sourceId} (${cached.filePath}):\n\n` +
								(existingDigest ? `${existingDigest}\n\n` : "") +
								text,
						},
					],
					structuredContent: payload,
				};
			} catch (err) {
				return {
					isError: true,
					content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
				};
			}
		},
	);

	server.registerTool(
		"notes_read_pdf_pages",
		{
			title: "Read Specific PDF Pages as Markdown",
			description:
				"Read a targeted range of up to 20 pages from a local PDF file as structured Markdown (for inspecting slides, textbooks, or papers during teaching or practice).",
			inputSchema: z.object({
				filePath: z.string().min(1).describe("Absolute or workspace-relative path to the local PDF file."),
				startPage: z
					.preprocess(healNumber, z.number().int().min(1))
					.optional()
					.describe("1-based first page to read (default 1)."),
				endPage: z
					.preprocess(healNumber, z.number().int().min(1))
					.optional()
					.describe("1-based last page to read (inclusive, max 20 pages per call)."),
			}),
		},
		async ({ filePath, startPage, endPage }) => {
			try {
				const res = await readPdfPageRange(filePath, { startPage, endPage });
				const header = `PDF ${res.filePath}: pages ${res.startPage}-${res.endPage} of ${res.totalPages}` +
					(res.skippedImagePages > 0 ? ` (${res.skippedImagePages} image-only page(s) skipped)` : "");
				return {
					content: [
						{
							type: "text",
							text: `${header}\n\n${res.markdown || "(No extractable text in the requested page range.)"}`,
						},
					],
					structuredContent: res,
				};
			} catch (err) {
				return {
					isError: true,
					content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
				};
			}
		},
	);

	server.registerTool(
		"notes_list_sources",
		{
			title: "List Imported Notes Sources",
			description: "List all notes/PDF files registered in the knowledge graph and how many propositions each contributed.",
			inputSchema: z.object({}),
		},
		async () => {
			const sources = ctx.graphStore.readSources();
			const graph = getGraph(ctx.graphStore);
			const counts = new Map<string, number>();
			for (const node of graph.nodes) {
				const seen = new Set(node.provenance.map((p) => p.chatId));
				for (const id of seen) counts.set(id, (counts.get(id) ?? 0) + 1);
			}
			const list = sources.map((s) => ({
				id: s.id,
				filePath: s.filePath,
				importedAt: s.importedAt,
				propositions: counts.get(s.id) ?? 0,
			}));
			const text =
				list.length === 0
					? "No notes or PDF files have been imported yet."
					: list.map((s, i) => `${i + 1}. ${s.filePath} (${s.propositions} props, imported ${s.importedAt}) — id: ${s.id}`).join("\n");
			return {
				content: [{ type: "text", text }],
				structuredContent: { sources: list },
			};
		},
	);
}
