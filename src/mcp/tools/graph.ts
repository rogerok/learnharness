import { randomBytes } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { chainsForSelection } from "../../core/chains.ts";
import {
	getGraph,
	graphSessionIndex,
	graphSessionPropositions,
	graphSnapshot,
	mergeFindings,
} from "../../core/graph.ts";
import { deleteChatTraces, deleteNodeTraces } from "../../core/graph-deletion.ts";
import { settleGraphLayout } from "../../core/layout-settle.ts";
import { createPropositionCandidateSearch, propositionCandidateBatch } from "../../core/proposition-candidates.ts";
import {
	buildSourceGraphDigest,
	computeSessionCoverage,
	recordSessionCoverage,
} from "../../core/session-coverage.ts";
import {
	applyOrganizationAction,
	chainSourceDirectory,
	parseOrganizationAction,
	placementOf,
	type SourceDirectory,
	type SourceEntry,
} from "../../core/source-organization.ts";
import type { McpServerContext } from "../context.ts";
import { healEnum, healJson } from "../heal.ts";
import { registerUiTool } from "../ui/register.ts";
import { UI_URIS } from "../ui/uris.ts";
import { buildCognitiveSnapshotForCtx } from "./cognitive.ts";

function buildSourceDirectory(ctx: McpServerContext): SourceDirectory {
	const organization = ctx.sourceOrganizationStore.read();
	const sessions = ctx.sessionStore.listSessions();
	const fileSources = ctx.graphStore.readSources();
	const graph = getGraph(ctx.graphStore);

	const sources: SourceEntry[] = [];
	const seen = new Set<string>();

	for (const s of sessions) {
		seen.add(s.id);
		sources.push({
			id: s.id,
			kind: "chat",
			chatKind: s.kind === "teaching" ? "teach" : "practice",
			label: placementOf(organization, s.id)?.name ?? s.title,
			createdAt: s.createdAt,
		});
	}

	for (const f of fileSources) {
		seen.add(f.id);
		const base = f.filePath.split(/[/\\]/).pop() || f.filePath;
		sources.push({
			id: f.id,
			kind: "notes",
			label: placementOf(organization, f.id)?.name ?? base,
			createdAt: f.importedAt,
			filePath: f.filePath,
		});
	}

	for (const node of graph.nodes) {
		for (const p of node.provenance) {
			if (!seen.has(p.chatId)) {
				seen.add(p.chatId);
				sources.push({
					id: p.chatId,
					kind: "missing",
					label: placementOf(organization, p.chatId)?.name ?? p.chatId,
					createdAt: null,
				});
			}
		}
	}

	return chainSourceDirectory({ organization, sources });
}

export function registerGraphTools(server: McpServer, ctx: McpServerContext): void {
	const deps = { chatStore: ctx.sessionStore, graphStore: ctx.graphStore };

	server.registerTool(
		"graph_list_sessions",
		{
			title: "List Knowledge Graph Sources & Sessions",
			description:
				"List every teaching session or imported-notes source that contributed propositions to the persistent knowledge graph.",
			inputSchema: z.object({
				mode: z
					.preprocess(healEnum(["prober", "auditor"]), z.enum(["prober", "auditor"]))
					.optional()
					.describe("`prober` includes birth/activity dates; `auditor` omits dates."),
			}),
		},
		async ({ mode }) => {
			const sessions = graphSessionIndex(deps);
			if (sessions.length === 0) {
				return {
					content: [{ type: "text", text: "The knowledge graph is empty — no session or file has contributed propositions yet." }],
					structuredContent: { sessions: [] },
				};
			}
			const includeDates = (mode ?? "prober") === "prober";
			const lines = sessions.map((s, i) => {
				const count = `${s.propositions} proposition${s.propositions === 1 ? "" : "s"}`;
				if (!includeDates) return `${i + 1}. ${s.name} (${s.kind}, ${count}) — id: ${s.id}`;
				return (
					`${i + 1}. ${s.name} (${s.kind}, ${count}, born ${s.createdAt ?? "unknown date"}` +
					`${s.updatedAt ? `, last active ${s.updatedAt}` : ""}) — id: ${s.id}`
				);
			});
			return {
				content: [{ type: "text", text: `${sessions.length} session(s) in the knowledge graph:\n${lines.join("\n")}` }],
				structuredContent: { sessions },
			};
		},
	);

	server.registerTool(
		"graph_list_propositions",
		{
			title: "List Propositions Born in a Source",
			description:
				"List propositions born in one knowledge-graph session or imported-notes source. " +
				"`names_only` returns handles for Prober/Practitioner; `full` includes full statements for Auditor.",
			inputSchema: z.object({
				session: z.string().min(1).describe("Session or source ID from graph_list_sessions."),
				mode: z
					.preprocess(healEnum(["names_only", "full"]), z.enum(["names_only", "full"]))
					.optional()
					.describe("Default `names_only`."),
			}),
		},
		async ({ session, mode }) => {
			const propositions = graphSessionPropositions(deps, session);
			if (propositions.length === 0) {
				return {
					content: [{ type: "text", text: `No propositions born in session "${session}". Call graph_list_sessions for current IDs.` }],
					structuredContent: { session, propositions: [] },
				};
			}
			const full = mode === "full";
			const nodes = full ? new Map(getGraph(ctx.graphStore).nodes.map((n) => [n.id, n])) : null;
			const items = propositions.map((p) => {
				const node = nodes?.get(p.nodeId);
				return {
					nodeId: p.nodeId,
					name: p.name,
					...(full ? { statement: node?.statement ?? "(unknown)" } : {}),
				};
			});
			const lines = items.map((p) =>
				full ? `- ${p.nodeId} :: ${p.name}\n  statement: ${p.statement}` : `- [${p.nodeId}] ${p.name}`,
			);
			return {
				content: [{ type: "text", text: `${items.length} proposition(s) born in ${session}:\n${lines.join("\n")}` }],
				structuredContent: { session, propositions: items },
			};
		},
	);

	server.registerTool(
		"graph_session_digest",
		{
			title: "Get Uncovered Teaching Steps & Existing Graph Digest for Session",
			description:
				"Returns the existing `THE GRAPH SO FAR` digest for a teaching session plus only the uncovered teaching steps " +
				"that have not yet been extracted into the knowledge graph, ready for `graph-extractor` -> `graph-auditor` -> `graph_merge_findings`.",
			inputSchema: z.object({
				sessionId: z.string().min(1).describe("Teaching sessionId (`ses_...`)."),
			}),
		},
		async ({ sessionId }) => {
			const session = ctx.sessionStore.getSession(sessionId);
			if (!session) {
				return { isError: true, content: [{ type: "text", text: `Session not found: ${sessionId}` }] };
			}
			const existingDigest = buildSourceGraphDigest(ctx.graphStore, sessionId);
			const cov = computeSessionCoverage(session, ctx.graphStore);
			const uncoveredText =
				cov.uncoveredSlots.length === 0
					? "All completed teaching steps in this session are already covered in the knowledge graph."
					: cov.uncoveredSlots.map((s) => s.summaryText).join("\n\n---\n\n");

			const text = [
				`Session: ${session.title} (${session.id})`,
				`Coverage: ${cov.coveredSteps} covered, ${cov.uncoveredSteps} uncovered (~${cov.uncoveredTokens} tokens)`,
				...(existingDigest ? ["", existingDigest] : []),
				"",
				"UNCOVERED TEACHING STEPS:",
				uncoveredText,
			].join("\n");

			return {
				content: [{ type: "text", text }],
				structuredContent: {
					sessionId: session.id,
					existingDigest,
					coverage: {
						coveredSteps: cov.coveredSteps,
						uncoveredSteps: cov.uncoveredSteps,
						uncoveredTokens: cov.uncoveredTokens,
						shouldExtractMilestone: cov.shouldExtractMilestone,
					},
					uncoveredSteps: cov.uncoveredSlots.map((s) => ({
						stepId: s.stepId,
						...(s.nodeId ? { nodeId: s.nodeId } : {}),
						...(s.nodeTitle ? { nodeTitle: s.nodeTitle } : {}),
						tokens: s.tokens,
						summaryText: s.summaryText,
					})),
				},
			};
		},
	);

	server.registerTool(
		"graph_find_candidates",
		{
			title: "Find Existing Knowledge Graph Candidates",
			description:
				"BM25 lexical lookup over existing knowledge-graph propositions to detect equivalent claims for identity auditing. " +
				"Returns up to 5 ranked candidates per finding with optional pagination offset.",
			inputSchema: z.object({
				propositions: z.preprocess(
					healJson(),
					z
						.array(
							z.object({
								id: z.string().min(1),
								name: z.string().min(1),
								statement: z.string().min(1),
								aliases: z.array(z.string()).default([]),
							}),
						)
						.min(1),
				),
				requests: z
					.preprocess(
						healJson(),
						z.array(
							z.object({
								id: z.string().min(1).describe("Proposed finding id to search for."),
								hints: z.array(z.string().min(1)).optional().describe("Alternative vocabulary words to broaden search."),
								offset: z.number().int().min(0).optional().describe("Pagination offset (multiples of 5)."),
							}),
						),
					)
					.optional()
					.describe("Defaults to searching all proposed propositions at offset 0."),
			}),
		},
		async ({ propositions, requests }) => {
			const search = createPropositionCandidateSearch(getGraph(ctx.graphStore).nodes);
			const reqList = requests ?? propositions.map((p) => ({ id: p.id }));
			try {
				const batch = propositionCandidateBatch(search, propositions, reqList);
				return {
					content: [{ type: "text", text: JSON.stringify(batch, null, 2) }],
					structuredContent: batch as unknown as Record<string, unknown>,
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
		"graph_merge_findings",
		{
			title: "Merge Audited Findings into Knowledge Graph",
			description:
				"The sole deterministic writer for the knowledge graph: validates chains and identity verdicts, merges new propositions/aliases/chains " +
				"into JSONL ledgers, records teaching-session coverage in coverage.jsonl, and settles the resting graph layout.",
			inputSchema: z.object({
				sourceId: z.string().min(1).describe("Session ID (`ses_...`) or imported notes source ID (`src_...`)."),
				findings: z.preprocess(
					healJson(),
					z.object({
						propositions: z.array(
							z.object({
								id: z.string().min(1),
								name: z.string().min(1),
								statement: z.string().min(1),
								aliases: z.array(z.string()).default([]),
								messageId: z.string().optional(),
							}),
						),
						chains: z.array(
							z.object({
								premises: z.array(z.string().min(1)).min(1),
								conclusion: z.string().min(1),
							}),
						),
					}),
				),
				verdicts: z.preprocess(
					healJson(),
					z.object({
						links: z.array(
							z.object({
								id: z.string().min(1).describe("Finding id from findings.propositions."),
								linkTo: z.string().min(1).describe("Existing graph node id (n_...) this finding is equivalent to."),
							}),
						),
					}),
				),
			}),
		},
		async ({ sourceId, findings, verdicts }) => {
			const existingIds = new Set(getGraph(ctx.graphStore).nodes.map((n) => n.id));
			const localIds = new Set(findings.propositions.map((p) => p.id));

			for (const chain of findings.chains) {
				const unknown = [...chain.premises, chain.conclusion].find((id) => !localIds.has(id) && !existingIds.has(id));
				if (unknown !== undefined) {
					return {
						isError: true,
						content: [
							{
								type: "text",
								text: `Invalid chain endpoint "${unknown}": must be a local finding id or an existing graph node id.`,
							},
						],
					};
				}
				if (chain.premises.includes(chain.conclusion)) {
					return {
						isError: true,
						content: [{ type: "text", text: "Invalid chain: a conclusion cannot be its own premise." }],
					};
				}
			}

			const foldedAt = new Date().toISOString();
			const stats = mergeFindings(sourceId, findings, verdicts, deps, { foldedAt });

			let coveredRecorded = 0;
			const teachingSession = ctx.sessionStore.getSession(sourceId);
			if (teachingSession && teachingSession.kind === "teaching") {
				coveredRecorded = recordSessionCoverage(teachingSession, ctx.graphStore, foldedAt);
			}

			settleGraphLayout(ctx.graphStore);

			return {
				content: [
					{
						type: "text",
						text:
							`Merged into knowledge graph for ${sourceId}: +${stats.nodes} new node(s), +${stats.chains ?? 0} new chain(s)` +
							(stats.droppedChains ? `, ${stats.droppedChains} redundant chain(s) simplified` : "") +
							(coveredRecorded > 0 ? `, ${coveredRecorded} teaching step(s) marked covered` : "") +
							".",
					},
				],
				structuredContent: {
					sourceId,
					stats,
					...(coveredRecorded > 0 ? { coveredRecorded } : {}),
				},
			};
		},
	);

	registerUiTool(
		server,
		"graph_view",
		{
			title: "Explore Knowledge Graph",
			description:
				"Inspect the persistent knowledge graph (propositions, reasoning chains, clusters, and sources). " +
				"Opens the interactive Knowledge Graph Explorer in Antigravity App and returns a text summary in CLI.",
			inputSchema: z.object({
				query: z.string().optional().describe("Optional filter substring across proposition names and statements."),
				sourceId: z.string().optional().describe("Optional filter by session/source ID."),
			}),
			_meta: {
				ui: { resourceUri: UI_URIS.graphExplorer },
				"com.google.antigravity/ui": {
					entrypoints: [
						{ type: "aux_pane", title: "Knowledge Graph" },
						{ type: "global", title: "Knowledge Graph" },
					],
				},
			},
		},
		async ({ query, sourceId }) => {
			const org = ctx.sourceOrganizationStore.read();
			const sourceNames: Record<string, string> = {};
			for (const [id, placement] of Object.entries(org.placements)) {
				if (placement.name) sourceNames[id] = placement.name;
			}
			const snapshot = graphSnapshot(deps, sourceNames);
			const sourceDirectory = buildSourceDirectory(ctx);
			const { snapshot: cogSnapshot } = buildCognitiveSnapshotForCtx(ctx);
			const cognitiveByNode = Object.fromEntries(
				Object.entries(cogSnapshot.nodes).map(([id, st]) => [
					id,
					{
						status: st.status,
						mastery: st.bkt.mastery,
						retrievability: st.retrievability,
						effectiveMastery: st.effectiveMastery,
						isDue: st.isDue,
						overdueDays: st.overdueDays,
						dueAt: st.fsrs.dueAt,
						stabilityDays: st.fsrs.stability,
						reps: st.fsrs.reps,
						lapses: st.fsrs.lapses,
						implicitReviews: st.fsrs.implicitReviews,
						lastImplicitCreditFrom: st.fsrs.lastImplicitCreditFrom,
						prerequisiteReady: st.prerequisiteReady,
						weakPrerequisites: st.weakPrerequisites,
						activeMisconceptions: st.activeMisconceptions.map((m) => ({
							id: m.id,
							wrongBelief: m.wrongBelief,
							correction: m.correction,
							severity: m.severity,
							status: m.status,
						})),
					},
				]),
			);
			const q = query?.trim().toLowerCase() ?? "";
			const filteredProps = snapshot.propositions.filter((n) => {
				if (sourceId && !snapshot.nodeSessions[n.id]?.includes(sourceId)) return false;
				if (q) {
					const hay = `${n.name}\n${n.statement}\n${n.aliases.join("\n")}`.toLowerCase();
					if (!hay.includes(q)) return false;
				}
				return true;
			});
			const reasoningChains = chainsForSelection(filteredProps, snapshot.chains);

			const cogSum = cogSnapshot.summary;
			const summary =
				filteredProps.length === 0
					? "Knowledge graph has no matching propositions."
					: [
							`Knowledge graph: ${filteredProps.length} proposition(s), ${snapshot.chains.length} reasoning chain(s), ${Object.keys(snapshot.sessions).length + Object.keys(snapshot.fileSources).length} source(s).`,
							`Cognitive summary: ${cogSum.masteredCount} mastered, ${cogSum.dueCount} due, ${cogSum.fragileCount} fragile/misconception, ${cogSum.unassessedCount} unassessed; active misconceptions: ${cogSum.activeMisconceptionsCount}.`,
							...filteredProps.slice(0, 30).map((n) => {
								const c = cogSnapshot.nodes[n.id];
								const tag = c
									? ` [BKT ${Math.round(c.bkt.mastery * 100)}%${c.retrievability !== null ? `, R ${Math.round(c.retrievability * 100)}%` : ""}, ${c.status}]`
									: "";
								return `- [${n.id}] ${n.name}${tag}: ${n.statement}`;
							}),
							...(filteredProps.length > 30 ? [`... and ${filteredProps.length - 30} more.`] : []),
						].join("\n");

			return {
				content: [{ type: "text", text: summary }],
				structuredContent: {
					snapshot,
					reasoningChains,
					sourceDirectory,
					cognitive: cognitiveByNode,
					cognitiveSummary: cogSum,
					...(q ? { query } : {}),
					...(sourceId ? { sourceId } : {}),
				},
			};
		},
	);

	server.registerTool(
		"graph_save_positions",
		{
			title: "Save Knowledge Graph Node Positions",
			description: "App-only helper: persist dragged node coordinates into positions.json.",
			inputSchema: z.object({
				positions: z.preprocess(
					healJson(),
					z.record(
						z.string(),
						z.object({
							x: z.number().finite(),
							y: z.number().finite(),
						}),
					),
				),
			}),
			_meta: {
				ui: {
					visibility: ["app"],
				},
			},
		},
		async ({ positions }) => {
			const current = ctx.graphStore.readPositions();
			const merged = { ...current, ...positions };
			ctx.graphStore.writePositions(merged);
			return {
				content: [{ type: "text", text: `Saved ${Object.keys(positions).length} position(s).` }],
				structuredContent: { ok: true, saved: Object.keys(positions).length },
			};
		},
	);

	server.registerTool(
		"graph_organize_sources",
		{
			title: "Organize Knowledge Graph Sources & Folders",
			description:
				"Create, rename, move, or delete folders and move/rename sources in the knowledge graph source directory.",
			inputSchema: z.object({
				action: z.preprocess(
					healEnum(["create-folder", "rename-folder", "rename-source", "move", "delete-folder"]),
					z.enum(["create-folder", "rename-folder", "rename-source", "move", "delete-folder"]),
				),
				id: z.string().optional().describe("Folder or source ID for rename/move/delete."),
				name: z.string().optional().describe("Folder or source name for create/rename."),
				kind: z
					.preprocess(healEnum(["source", "folder"]), z.enum(["source", "folder"]))
					.optional()
					.describe("Target kind for move."),
				parentId: z
					.string()
					.nullable()
					.optional()
					.describe("Parent folder ID or null for root."),
			}),
			_meta: {
				ui: {
					visibility: ["model", "app"],
				},
			},
		},
		async (args) => {
			try {
				const normalizedInput: Record<string, unknown> = {
					...args,
					...(args.parentId === undefined ? { parentId: null } : {}),
				};
				const parsed = parseOrganizationAction(normalizedInput);
				const current = ctx.sourceOrganizationStore.read();
				const directory = buildSourceDirectory(ctx);
				const sourceIds = new Set(directory.sources.map((s) => s.id));

				let nextState;
				if (parsed.action === "rename-source") {
					if (!sourceIds.has(parsed.id)) {
						throw new Error("Source no longer exists.");
					}
					nextState = structuredClone(current);
					const prevPlacement = placementOf(nextState, parsed.id);
					nextState.placements[parsed.id] = {
						folderId: prevPlacement?.folderId ?? null,
						name: parsed.name,
					};
				} else {
					nextState = applyOrganizationAction(current, parsed, sourceIds, {
						id: `fld_${randomBytes(4).toString("hex")}`,
						createdAt: new Date().toISOString(),
					});
				}
				ctx.sourceOrganizationStore.write(nextState);
				const updatedDirectory = buildSourceDirectory(ctx);
				return {
					content: [{ type: "text", text: `Applied source organization action: ${parsed.action}.` }],
					structuredContent: { ok: true, sourceDirectory: updatedDirectory },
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
		"graph_delete_source",
		{
			title: "Delete Source Contributions from Knowledge Graph",
			description:
				"Remove a session or imported file's traces from the knowledge graph (`preserve-graph` keeps shared/derived nodes; " +
				"`delete-nodes` removes all provenance and orphan nodes).",
			inputSchema: z.object({
				sourceId: z.string().min(1),
				mode: z.preprocess(
					healEnum(["preserve-graph", "delete-nodes"]),
					z.enum(["preserve-graph", "delete-nodes"]),
				),
			}),
			_meta: {
				ui: {
					visibility: ["model", "app"],
				},
			},
		},
		async ({ sourceId, mode }) => {
			const stats = deleteChatTraces(ctx.graphStore, sourceId, mode);
			if (mode === "delete-nodes") {
				ctx.graphStore.deleteSources(new Set([sourceId]));
			}
			settleGraphLayout(ctx.graphStore);
			return {
				content: [
					{
						type: "text",
						text:
							`Removed traces for ${sourceId} (${mode}): ${stats.nodesRemoved} node(s) removed, ` +
							`${stats.chainsRemoved} chain(s) removed.`,
					},
				],
				structuredContent: { sourceId, mode, stats },
			};
		},
	);

	server.registerTool(
		"graph_delete_node",
		{
			title: "Delete Proposition or Chain from Knowledge Graph",
			description: "Permanently remove a single proposition (`n_...`) or reasoning chain (`arg_...`) from the knowledge graph.",
			inputSchema: z.object({
				nodeId: z.string().min(1),
			}),
			_meta: {
				ui: {
					visibility: ["model", "app"],
				},
			},
		},
		async ({ nodeId }) => {
			const stats = deleteNodeTraces(ctx.graphStore, nodeId);
			if (!stats) {
				return { isError: true, content: [{ type: "text", text: `Node or argument not found: ${nodeId}` }] };
			}
			settleGraphLayout(ctx.graphStore);
			return {
				content: [{ type: "text", text: `Deleted ${nodeId} (${stats.chainsRemoved} chain line(s) removed).` }],
				structuredContent: { nodeId, stats },
			};
		},
	);
}
