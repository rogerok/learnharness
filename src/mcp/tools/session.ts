import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { derivePlanStatusesFromNodeIds, derivedNodeStatus } from "../../core/contracts/plan.ts";
import type { McpServerContext } from "../context.ts";

export function registerSessionTools(server: McpServer, ctx: McpServerContext): void {
	server.registerTool(
		"session_start",
		{
			title: "Start Learning or Practice Session",
			description:
				"Create and persist a new LearnHarness session (`teaching` starts in `probing`; `practice` starts in `practicing`). " +
				"Returns the `sessionId` required by teaching or practice tools.",
			inputSchema: z.object({
				kind: z.enum(["teaching", "practice"]).describe("Session mode: teaching (Prober -> Plan -> Teacher) or practice (Practitioner)."),
				title: z.string().min(1).describe("Short human-readable session title."),
				goal: z.string().optional().describe("What the learner wants to understand or practice."),
				selectedNodeIds: z
					.array(z.string().min(1))
					.optional()
					.describe("Optional knowledge-graph proposition IDs selected for practice or context."),
			}),
		},
		async ({ kind, title, goal, selectedNodeIds }) => {
			const session = ctx.sessionStore.createSession({ kind, title, goal, selectedNodeIds });
			let selectedSummary = "";
			if (selectedNodeIds && selectedNodeIds.length > 0) {
				const nodes = new Map(
					ctx.graphStore.readNodes().map((n) => [n.id, n]),
				);
				const lines = selectedNodeIds.map((id) => {
					const node = nodes.get(id);
					return node ? `- [${node.id}] ${node.name}: ${node.statement}` : `- [${id}] (not found in graph)`;
				});
				selectedSummary = `\n\nSelected propositions:\n${lines.join("\n")}`;
			}
			const payload = {
				sessionId: session.id,
				kind: session.kind,
				phase: session.phase,
				title: session.title,
				...(session.goal ? { goal: session.goal } : {}),
				...(session.selectedNodeIds ? { selectedNodeIds: session.selectedNodeIds } : {}),
			};
			return {
				content: [
					{
						type: "text",
						text:
							`Started ${session.kind} session "${session.title}" (sessionId: ${session.id}, phase: ${session.phase}).` +
							selectedSummary,
					},
				],
				structuredContent: payload,
			};
		},
	);

	server.registerTool(
		"session_status",
		{
			title: "Get Session Status",
			description:
				"Read the current state of a LearnHarness session: phase, active plan with derived node statuses (visited/current/upcoming), " +
				"pending question, or active practice problem (without leaking hidden commitments).",
			inputSchema: z.object({
				sessionId: z.string().min(1).describe("The sessionId returned by session_start."),
			}),
		},
		async ({ sessionId }) => {
			const session = ctx.sessionStore.getSession(sessionId);
			if (!session) {
				return {
					isError: true,
					content: [{ type: "text", text: `Session not found: ${sessionId}` }],
				};
			}

			const planStatus = session.tree
				? (() => {
						const derived = derivePlanStatusesFromNodeIds(session.tree, session.nodeHistory);
						return {
							version: session.tree.version,
							current: derived.current,
							nodes: session.tree.nodes.map((n) => ({
								id: n.id,
								title: n.title,
								status: derivedNodeStatus(derived, n.id),
							})),
							edges: session.tree.edges,
						};
					})()
				: undefined;

			const summaryLines = [
				`Session: ${session.title} (${session.id})`,
				`Kind: ${session.kind} | Phase: ${session.phase}`,
				...(session.goal ? [`Goal: ${session.goal}`] : []),
				...(planStatus
					? [
							`Plan (v${planStatus.version}, current: ${planStatus.current ?? "none"}):`,
							...planStatus.nodes.map((n) => `  - [${n.status}] ${n.id}: ${n.title}`),
						]
					: []),
				...(session.pendingQuestion
					? [`Pending question (${session.pendingQuestion.tool}, id: ${session.pendingQuestion.id}): ${session.pendingQuestion.data.question}`]
					: []),
				...(session.activeProblem
					? [`Active problem (${session.activeProblem.mode}, id: ${session.activeProblem.id}): ${session.activeProblem.statement}`]
					: []),
			];

			return {
				content: [{ type: "text", text: summaryLines.join("\n") }],
				structuredContent: {
					sessionId: session.id,
					kind: session.kind,
					phase: session.phase,
					title: session.title,
					goal: session.goal,
					plan: planStatus,
					pendingQuestion: session.pendingQuestion
						? {
								id: session.pendingQuestion.id,
								tool: session.pendingQuestion.tool,
								question: session.pendingQuestion.data.question,
								mode: session.pendingQuestion.data.mode,
							}
						: null,
					activeProblem: session.activeProblem
						? {
								id: session.activeProblem.id,
								mode: session.activeProblem.mode,
								statement: session.activeProblem.statement,
								attemptsCount: session.activeProblem.attempts.length,
							}
						: null,
					answeredCount: session.answeredQuestions.length,
					concludedProblemsCount: session.concludedProblems.length,
				},
			};
		},
	);

	server.registerTool(
		"session_list",
		{
			title: "List Learning Sessions",
			description: "List saved LearnHarness teaching and practice sessions, newest first.",
			inputSchema: z.object({
				kind: z.enum(["teaching", "practice"]).optional().describe("Filter by session kind."),
				limit: z.number().int().min(1).max(100).optional().describe("Max sessions to return (default 20)."),
			}),
		},
		async ({ kind, limit }) => {
			const all = ctx.sessionStore.listSessions();
			const filtered = kind ? all.filter((s) => s.kind === kind) : all;
			const sliced = filtered.slice(0, limit ?? 20);
			const text =
				sliced.length === 0
					? "No sessions saved yet."
					: sliced
							.map(
								(s, idx) =>
									`${idx + 1}. ${s.title} (${s.kind}, phase: ${s.phase}, updated ${s.updatedAt}) — id: ${s.id}`,
							)
							.join("\n");
			return {
				content: [{ type: "text", text }],
				structuredContent: {
					sessions: sliced.map((s) => ({
						id: s.id,
						kind: s.kind,
						phase: s.phase,
						title: s.title,
						goal: s.goal,
						updatedAt: s.updatedAt,
					})),
				},
			};
		},
	);
}
