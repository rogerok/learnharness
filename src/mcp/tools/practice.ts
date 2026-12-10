import { randomBytes } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveTargetId } from "../../core/chains.ts";
import { getGraph } from "../../core/graph.ts";
import type { GraphStore } from "../../core/ports.ts";
import type { ConcludedProblemRecord } from "../../store/sessions.ts";
import type { McpServerContext } from "../context.ts";
import { healBoolean, healEnum, healNullableEnum } from "../heal.ts";
import { registerUiTool } from "../ui/register.ts";
import { UI_URIS } from "../ui/uris.ts";

function parseTargetArg(raw: unknown) {
	if (typeof raw === "string") {
		try {
			const parsed: unknown = JSON.parse(raw);
			if (Array.isArray(parsed)) return parsed;
			if (typeof parsed === "string" && parsed.trim()) return [parsed.trim()];
		} catch {
			if (raw.trim()) return [raw.trim()];
		}
	}
	return raw;
}

export function resolveTargetNames(
	graphStore: GraphStore,
	target?: string[],
): Array<{ id: string; name: string }> | undefined {
	if (!target || target.length === 0) return undefined;
	const byId = new Map(getGraph(graphStore).nodes.map((n) => [n.id, n.name]));
	return target.map((id) => ({ id, name: byId.get(id) ?? id }));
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
				"If a previous problem is still active, it is automatically closed as dismissed.",
			inputSchema: z.object({
				sessionId: z.string().min(1).describe("Practice sessionId from session_start."),
				statement: z.string().min(1).describe(
					"REQUIRED — self-contained problem statement (markdown + LaTeX). Never announces the target proposition.",
				),
				mode: z
					.preprocess(
						healEnum(["recall", "discrimination", "composition"]),
						z.enum(["recall", "discrimination", "composition"]),
					)
					.describe("Demand mode: recall, discrimination, or composition."),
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

			let nextConcluded = session.concludedProblems;
			let dismissedNote = "";
			if (session.activeProblem) {
				const prev = session.activeProblem;
				const dismissedRecord: ConcludedProblemRecord = {
					id: prev.id,
					statement: prev.statement,
					mode: prev.mode,
					...(prev.target ? { target: prev.target } : {}),
					modelSolution: prev.modelSolution,
					outcome: "dismissed",
					verdict: "Superseded by next problem.",
					rung: null,
					missClass: null,
					retest: false,
					attempts: prev.attempts,
					concludedAt: new Date().toISOString(),
				};
				nextConcluded = [...nextConcluded, dismissedRecord];
				dismissedNote = `(Note: previous active problem ${prev.id} was automatically closed as dismissed.)\n`;
			}

			const problemId = `prob_${randomBytes(6).toString("hex")}`;
			const createdAt = new Date().toISOString();
			ctx.sessionStore.saveSession({
				...session,
				concludedProblems: nextConcluded,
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

			const targetNames = resolveTargetNames(ctx.graphStore, normalizedTarget);

			// IMPORTANT: Never include modelSolution in client-visible structuredContent or text!
			return {
				content: [
					{
						type: "text",
						text:
							`${dismissedNote}[PRACTICE PROBLEM · ${mode}] (problemId: ${problemId})\n\n${statement}\n\n` +
							"STOP HERE and wait for the learner's thinking or answer attempt.",
					},
				],
				structuredContent: {
					sessionId,
					problemId,
					status: "active",
					mode,
					statement,
					...(normalizedTarget ? { target: normalizedTarget } : {}),
					...(targetNames ? { targetNames } : {}),
					attempts: [],
				},
			};
		},
	);

	server.registerTool(
		"submit_attempt",
		{
			title: "Submit Practice Attempt or Thinking",
			description: "Record the learner's thinking trace or claimed answer for the active practice problem.",
			inputSchema: z.object({
				sessionId: z.string().min(1),
				thinking: z.string().min(1).describe("Learner's working trace, stuck note, or explanation."),
				claimedAnswer: z.string().optional().describe("Optional explicit final answer claim."),
			}),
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
			const targetNames = resolveTargetNames(ctx.graphStore, active.target);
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
					...(active.target ? { target: active.target } : {}),
					...(targetNames ? { targetNames } : {}),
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
				outcome: z.preprocess(
					healEnum(["solved", "solvedWithHints", "movedOn", "surrendered", "dismissed"]),
					z.enum(["solved", "solvedWithHints", "movedOn", "surrendered", "dismissed"]),
				),
				verdict: z.string().min(1).describe("Plain-language verdict: what was credited, where it broke."),
				rung: z
					.preprocess(
						healNullableEnum(["R0", "R1", "R2", "R3", "R4", "R5"]),
						z.enum(["R0", "R1", "R2", "R3", "R4", "R5"]).nullable(),
					)
					.describe("Hint rung needed, or null if no hint."),
				missClass: z
					.preprocess(
						healNullableEnum(["cue", "discrimination", "execution", "careless", "structural"]),
						z.enum(["cue", "discrimination", "execution", "careless", "structural"]).nullable(),
					)
					.describe("Miss classification, or null if no miss."),
				retest: z
					.preprocess(healBoolean, z.boolean())
					.describe("True marks this item for a fresh-surface retest before the session ends."),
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
			const record: ConcludedProblemRecord = {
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
				attempts: active.attempts,
				concludedAt,
			};

			ctx.sessionStore.saveSession({
				...session,
				activeProblem: undefined,
				concludedProblems: [...session.concludedProblems, record],
			});

			const targetNames = resolveTargetNames(ctx.graphStore, active.target);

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
					...(active.target ? { target: active.target } : {}),
					...(targetNames ? { targetNames } : {}),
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
