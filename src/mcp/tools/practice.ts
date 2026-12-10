import { randomBytes } from "node:crypto";
import { registerUiTool } from "../ui/register.ts";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveTargetId } from "../../core/chains.ts";
import { getGraph } from "../../core/graph.ts";
import type { McpServerContext } from "../context.ts";
import { UI_URIS } from "../ui/uris.ts";

function parseTargetArg(raw: unknown) {
	if (typeof raw === "string") {
		try {
			const parsed = JSON.parse(raw);
			if (Array.isArray(parsed)) return parsed;
		} catch {
			return [raw];
		}
	}
	return raw;
}

export function registerPracticeTools(server: McpServer, ctx: McpServerContext): void {
	registerUiTool(
		server,
		"problem",
		{
			title: "Pose Practice Problem",
			description:
				"Pose one practice problem. Ends the turn while the learner works. " +
				"The committed modelSolution stays hidden from the learner until conclude is called. " +
				"Only one problem may be active at a time.",
			inputSchema: z.object({
				sessionId: z.string().min(1).describe("Practice sessionId from session_start."),
				statement: z.string().min(1).describe(
					"REQUIRED — self-contained problem statement (markdown + LaTeX). Never announces the target proposition.",
				),
				mode: z.enum(["recall", "discrimination", "composition"]).describe("Demand mode: recall, discrimination, or composition."),
				target: z
					.preprocess(parseTargetArg, z.array(z.string().min(1)))
					.optional()
					.describe("Optional proposition IDs from the knowledge graph that this problem exercises."),
				modelSolution: z.string().min(1).describe(
					"REQUIRED — complete worked solution committed before posing. Revealed verbatim by conclude.",
				),
			}),
			_meta: { ui: { resourceUri: UI_URIS.problemCard } },
		},
		async ({ sessionId, statement, mode, target, modelSolution }) => {
			const session = ctx.sessionStore.getSession(sessionId);
			if (!session) {
				return { isError: true, content: [{ type: "text", text: `Session not found: ${sessionId}` }] };
			}
			if (session.kind !== "practice") {
				return { isError: true, content: [{ type: "text", text: `Session ${sessionId} is a teaching session, not a practice session.` }] };
			}
			if (session.activeProblem) {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: "A problem is already active — call conclude on it before posing the next one.",
						},
					],
				};
			}

			let normalizedTarget: string[] | undefined;
			if (target && target.length > 0) {
				const graphNodes = getGraph(ctx.graphStore).nodes;
				const resolved = target.map((t) => ({ raw: t, id: resolveTargetId(t, graphNodes) }));
				const unknown = resolved.filter((r) => r.id === null).map((r) => r.raw);
				if (unknown.length > 0) {
					return {
						isError: true,
						content: [
							{
								type: "text",
								text:
									`target ${JSON.stringify(unknown)} is not a known proposition — targets must be proposition ids from the session context; ` +
									"if the material is not in the map, omit target entirely.",
							},
						],
					};
				}
				normalizedTarget = resolved.map((r) => r.id!);
			}

			const problemId = `prob_${randomBytes(6).toString("hex")}`;
			const createdAt = new Date().toISOString();
			ctx.sessionStore.saveSession({
				...session,
				activeProblem: {
					id: problemId,
					statement,
					mode,
					...(normalizedTarget ? { target: normalizedTarget } : {}),
					modelSolution,
					createdAt,
					attempts: [],
				},
			});

			// IMPORTANT: Never include modelSolution in client-visible structuredContent or text!
			return {
				content: [
					{
						type: "text",
						text:
							`[PRACTICE PROBLEM · ${mode}] (problemId: ${problemId})\n\n${statement}\n\n` +
							"STOP HERE and wait for the learner's thinking or answer attempt.",
					},
				],
				structuredContent: {
					sessionId,
					problemId,
					status: "active",
					mode,
					statement,
					attempts: [],
				},
			};
		},
	);

	registerUiTool(
		server,
		"submit_attempt",
		{
			title: "Submit Practice Attempt or Thinking",
			description: "Record the learner's thinking trace or claimed answer for the active practice problem.",
			inputSchema: z.object({
				sessionId: z.string().min(1),
				thinking: z.string().min(1).describe("Learner's working trace, stuck note, or explanation."),
				claimedAnswer: z.string().optional().describe("Optional explicit final answer claim."),
			}),
			_meta: {
				ui: {
					resourceUri: UI_URIS.problemCard,
					visibility: ["model", "app"],
				},
			},
		},
		async ({ sessionId, thinking, claimedAnswer }) => {
			const session = ctx.sessionStore.getSession(sessionId);
			if (!session) {
				return { isError: true, content: [{ type: "text", text: `Session not found: ${sessionId}` }] };
			}
			const active = session.activeProblem;
			if (!active) {
				return { isError: true, content: [{ type: "text", text: "No active problem in this session." }] };
			}
			const entry = {
				at: new Date().toISOString(),
				thinking: thinking.trim(),
				...(claimedAnswer?.trim() ? { claimedAnswer: claimedAnswer.trim() } : {}),
			};
			const attempts = [...active.attempts, entry];
			ctx.sessionStore.saveSession({
				...session,
				activeProblem: {
					...active,
					attempts,
				},
			});
			return {
				content: [
					{
						type: "text",
						text: `Recorded learner attempt #${attempts.length} for problem ${active.id}.`,
					},
				],
				structuredContent: {
					sessionId,
					problemId: active.id,
					status: "active",
					mode: active.mode,
					statement: active.statement,
					attempts,
				},
			};
		},
	);

	registerUiTool(
		server,
		"conclude",
		{
			title: "Conclude Active Practice Problem",
			description:
				"Conclude the active practice problem: records outcome, verdict, hint rung, missClass, and retest flag, " +
				"and reveals the committed modelSolution verbatim. End your turn after responding so the learner chooses when to move on.",
			inputSchema: z.object({
				sessionId: z.string().min(1),
				outcome: z.enum(["solved", "solvedWithHints", "movedOn", "surrendered", "dismissed"]),
				verdict: z.string().min(1).describe("Plain-language verdict: what was credited, where it broke."),
				rung: z.enum(["R0", "R1", "R2", "R3", "R4", "R5"]).nullable().describe("Hint rung needed, or null if no hint."),
				missClass: z
					.enum(["cue", "discrimination", "execution", "careless", "structural"])
					.nullable()
					.describe("Miss classification, or null if no miss."),
				retest: z.boolean().describe("True marks this item for a fresh-surface retest before the session ends."),
			}),
			_meta: { ui: { resourceUri: UI_URIS.problemCard } },
		},
		async ({ sessionId, outcome, verdict, rung, missClass, retest }) => {
			const session = ctx.sessionStore.getSession(sessionId);
			if (!session) {
				return { isError: true, content: [{ type: "text", text: `Session not found: ${sessionId}` }] };
			}
			const active = session.activeProblem;
			if (!active) {
				return {
					isError: true,
					content: [{ type: "text", text: "No active problem to conclude — pose one first." }],
				};
			}

			const concludedAt = new Date().toISOString();
			const record = {
				id: active.id,
				statement: active.statement,
				mode: active.mode,
				...(active.target ? { target: active.target } : {}),
				modelSolution: active.modelSolution,
				outcome,
				verdict,
				rung,
				missClass,
				retest,
				concludedAt,
			};

			ctx.sessionStore.saveSession({
				...session,
				activeProblem: undefined,
				concludedProblems: [...session.concludedProblems, record],
			});

			return {
				content: [
					{
						type: "text",
						text:
							`Problem concluded (${outcome}). Verdict: ${verdict}\n\n` +
							`Committed model solution:\n${active.modelSolution}`,
					},
				],
				structuredContent: {
					sessionId,
					problemId: active.id,
					status: "concluded",
					mode: active.mode,
					statement: active.statement,
					outcome,
					verdict,
					rung,
					missClass,
					retest,
					modelSolution: active.modelSolution,
					attempts: active.attempts,
				},
			};
		},
	);
}
