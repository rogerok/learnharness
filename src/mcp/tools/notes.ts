import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getGraph } from "../../core/graph.ts";
import { placeImportedSource } from "../../core/source-organization.ts";
import { readAndPrepareNotesFile } from "../../import/notes.ts";
import type { McpServerContext } from "../context.ts";

function buildSourceDigest(ctx: McpServerContext, sourceId: string): string {
	const graph = getGraph(ctx.graphStore);
	const nameOf = new Map(graph.nodes.map((n) => [n.id, n.name]));
	const ours = graph.nodes.filter((n) => n.provenance.some((pt) => pt.chatId === sourceId));
	const ourChains = graph.chains.filter((c) => c.provenance.some((pt) => pt.chatId === sourceId));
	if (ours.length === 0 && ourChains.length === 0) return "";
	const lines: string[] = [
		"THE GRAPH SO FAR — everything already extracted from this source (reference these ids verbatim):",
	];
	for (const n of ours) {
		lines.push(`  ${n.id} | ${n.name} | ${n.statement.replace(/\s+/g, " ")}`);
	}
	if (ourChains.length > 0) {
		lines.push("DERIVATIONS ALREADY RECORDED (build on these; do not re-derive them):");
		for (const c of ourChains) {
			const names = c.premises.map((p) => nameOf.get(p) ?? p).join(" ∧ ");
			lines.push(`  [${c.premises.join(" + ")} ⇒ ${c.conclusion}]  ${names} ⇒ ${nameOf.get(c.conclusion) ?? c.conclusion}`);
		}
	}
	return lines.join("\n");
}

export function registerNotesTools(server: McpServer, ctx: McpServerContext): void {
	server.registerTool(
		"notes_prepare_import",
		{
			title: "Prepare Notes or PDF File for Knowledge Graph Import",
			description:
				"Validate a local notes file (.md, .txt, .rst, .org, .adoc, .tex, .pdf <= 25 MiB), convert PDF to Markdown if needed, " +
				"register the source in sources.json, and return token-bounded chunks plus the existing source digest for sequential " +
				"graph-extractor -> graph-auditor -> graph_merge_findings execution.",
			inputSchema: z.object({
				filePath: z.string().min(1).describe("Absolute or workspace-relative path to the local notes or PDF file."),
				chunkTokens: z.number().int().min(512).max(16384).optional().describe("Token budget per chunk (default 4096)."),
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
				const nextOrg = placeImportedSource(org, prepared.sourceId, prepared.filePath, () => ({
					id: `fld_${Date.now().toString(36)}`,
					createdAt: importedAt,
				}));
				if (nextOrg !== org) {
					ctx.sourceOrganizationStore.write(nextOrg);
				}

				const existingDigest = buildSourceDigest(ctx, prepared.sourceId);
				const payload = {
					sourceId: prepared.sourceId,
					filePath: prepared.filePath,
					totalChunks: prepared.chunks.length,
					chunks: prepared.chunks.map((chunk, i) => ({
						index: i + 1,
						total: prepared.chunks.length,
						text: chunk,
					})),
					existingDigest,
					...(prepared.notice ? { notice: prepared.notice } : {}),
				};

				return {
					content: [
						{
							type: "text",
							text:
								`Prepared notes import for ${prepared.filePath} (sourceId: ${prepared.sourceId}, ${prepared.chunks.length} chunk(s)).` +
								(prepared.notice ? `\nNotice: ${prepared.notice}` : "") +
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
