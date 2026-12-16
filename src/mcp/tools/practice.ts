import { randomBytes } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveTargetId } from "../../core/chains.ts";
import { deriveRatingFromPractice } from "../../core/cognitive/index.ts";
import type { MisconceptionRecord, NodeUpdateDelta } from "../../core/contracts/cognitive.ts";
import { getGraph } from "../../core/graph.ts";
import type { GraphStore } from "../../core/ports.ts";
import type { ConcludedProblemRecord } from "../../store/sessions.ts";
import type { McpServerContext } from "../context.ts";
import { healBoolean, healEnum, healJson, healNullableEnum, healNumber } from "../heal.ts";
import { registerUiTool } from "../ui/register.ts";
import { UI_URIS } from "../ui/uris.ts";
import { formatDeltasForModel, recordEvidenceEvents, recordMisconceptionEntry } from "./cognitive.ts";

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
			description: "Record the learner's thinking trace, claimed answer, and optional confidence (0-100) for the active practice problem.",
			inputSchema: z.object({
				sessionId: z.string().min(1),
				thinking: z.string().min(1).describe("Learner's working trace, stuck note, or explanation."),
				claimedAnswer: z.string().optional().describe("Optional explicit final answer claim."),
				confidence: z
					.preprocess(healNumber, z.number().min(0).max(100))
					.optional()
					.describe("Optional learner stated confidence (0-100) in the claimed answer."),
			}),
		},
		async ({ sessionId, thinking, claimedAnswer, confidence }) => {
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
				...(confidence !== undefined ? { confidence: Math.max(0, Math.min(100, Math.round(confidence))) } : {}),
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
				confidence: z
					.preprocess(healNumber, z.number().min(0).max(100))
					.optional()
					.describe("Optional learner stated confidence (0-100); falls back to latest attempt confidence if present."),
				misconception: z
					.preprocess(
						healJson(),
						z.object({
							wrongBelief: z.string().min(1),
							correction: z.string().min(1),
							severity: z
								.preprocess(healEnum(["low", "medium", "high"]), z.enum(["low", "medium", "high"]))
								.optional(),
						}),
					)
					.optional()
					.describe("Optional learner misconception discovered during this problem, persisted into the cognitive ledger."),
			}),
			_meta: { ui: { resourceUri: UI_URIS.problemCard } },
		},
		async ({ sessionId, outcome, verdict, rung, missClass, retest, confidence, misconception }) => {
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

			const latestAttemptConfidence = [...active.attempts]
				.reverse()
				.find((a) => a.confidence !== undefined)?.confidence;
			const effectiveConfidence = confidence ?? latestAttemptConfidence;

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
				...(effectiveConfidence !== undefined ? { confidence: Math.max(0, Math.min(100, Math.round(effectiveConfidence))) } : {}),
				attempts: active.attempts,
				concludedAt,
			};

			ctx.sessionStore.saveSession({
				...session,
				activeProblem: undefined,
				concludedProblems: [...session.concludedProblems, record],
			});

			// Automatic cognitive engine update (BKT + FSRS-5 + FIRe + calibration + optional misconception).
			let cognitiveDeltas: NodeUpdateDelta[] = [];
			let recordedMisconception: MisconceptionRecord | null = null;
			const derived = deriveRatingFromPractice({
				outcome,
				rung,
				missClass,
				confidence: effectiveConfidence,
				attempts: active.attempts.length,
			});

			let firstEvidenceId: string | undefined;
			if (derived && active.target && active.target.length > 0) {
				const res = recordEvidenceEvents(
					ctx,
					active.target.map((nodeId) => ({
						nodeId,
						source: "practice" as const,
						outcome: derived.outcome,
						rating: derived.rating,
						at: concludedAt,
						confidence: effectiveConfidence,
						rung,
						missClass,
						mode: active.mode,
						sessionId,
						itemId: active.id,
						attempts: active.attempts.length,
						surfaceSummary: active.statement,
					})),
					concludedAt,
				);
				cognitiveDeltas = res.deltas;
				firstEvidenceId = res.events[0]?.id;
			}

			if (misconception) {
				const mcRes = recordMisconceptionEntry(ctx, {
					action: "record",
					nodeIds: active.target,
					topic: active.target?.length ? undefined : session.title,
					wrongBelief: misconception.wrongBelief,
					correction: misconception.correction,
					severity: misconception.severity,
					confidence: effectiveConfidence,
					sessionId,
					evidenceId: firstEvidenceId,
					at: concludedAt,
				});
				recordedMisconception = mcRes.record;
			}

			const targetNames = resolveTargetNames(ctx.graphStore, active.target);
			const cogText = formatDeltasForModel(cognitiveDeltas);
			const mcText = recordedMisconception
				? `Recorded misconception [${recordedMisconception.id}] (${recordedMisconception.severity}): "${recordedMisconception.wrongBelief}" -> "${recordedMisconception.correction}"`
				: !misconception && (missClass === "structural" || missClass === "discrimination")
					? "Tip: if a specific false mental model caused this miss, record it via cognitive_record_misconception."
					: "";

			const textSections = [
				`Problem concluded (${outcome}). Verdict: ${verdict}`,
				`Committed model solution:\n${active.modelSolution}`,
				...(cogText ? [cogText] : []),
				...(mcText ? [mcText] : []),
			];

			return {
				content: [
					{
						type: "text",
						text: textSections.join("\n\n"),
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
					...(effectiveConfidence !== undefined ? { confidence: Math.max(0, Math.min(100, Math.round(effectiveConfidence))) } : {}),
					modelSolution: active.modelSolution,
					attempts: active.attempts,
					...(cognitiveDeltas.length > 0 ? { cognitiveDeltas } : {}),
					...(recordedMisconception ? { misconception: recordedMisconception } : {}),
				},
			};
		},
	);
}
