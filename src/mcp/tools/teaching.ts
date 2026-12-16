import { randomBytes } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { classifyConfidenceSignal, deriveRatingFromQuiz } from "../../core/cognitive/index.ts";
import type { NodeUpdateDelta } from "../../core/contracts/cognitive.ts";
import { derivePlanStatusesFromNodeIds, derivedNodeStatus } from "../../core/contracts/plan.ts";
import { PROBE_DONE_ACK_TEXT } from "../../core/contracts/probe.ts";
import { parseMermaidPlan } from "../../core/mermaid-plan.ts";
import { createTree, PlanTreeError } from "../../core/plan-tree.ts";
import {
	askOptionProblems,
	buildAnswer,
	compactAnswerForModel,
	dismissedAnswer,
	explainInputProblems,
	normalizeOptions,
	optionLetterAt,
	questionDisplayOptions,
	quizInputProblems,
	resolveCorrect,
	type QuestionData,
} from "../../core/question-core.ts";
import { computeSessionCoverage } from "../../core/session-coverage.ts";
import type { AnsweredQuestionRecord, PendingQuestionState, QuestionToolName, SessionRecord } from "../../store/sessions.ts";
import type { McpServerContext } from "../context.ts";
import { healBoolean, healCorrectAnswer, healEnum, healJson, healNumber } from "../heal.ts";
import { registerUiTool } from "../ui/register.ts";
import { UI_URIS } from "../ui/uris.ts";
import { formatDeltasForModel, recordEvidenceEvents, resolveGraphNodeRefs } from "./cognitive.ts";

const PLAN_NODE_IDS_REMINDER =
	"These are the plan's node ids — the only valid nodeId values for every quiz and explain call from here on. Reference them exactly.";

export const quizExampleBody = {
	question: "A signal is $y=\\sin(2x)$ and $\\frac{dx}{dt}=3$. What is $\\frac{dy}{dt}$?",
	options: [
		{ label: "$6\\cos(2x)$", value: "a" },
		{ label: "$2\\cos(2x)$", value: "b" },
		{ label: "$3\\cos(2x)$", value: "c" },
	],
	explanation:
		"The phase changes twice as fast as $x$; multiply by the sine's slope:\n$$\n\\frac{dy}{dt}=\\cos(2x)\\cdot2\\cdot3=6\\cos(2x)\n$$",
	correctAnswer: "a",
};

const quizOptionSchema = z.object({
	label: z.string().min(1).describe("Display label for the answer option — a bare claim, no reasoning."),
	value: z.string().optional().describe("Optional stable machine-readable value; defaults to label."),
});

const askOptionSchema = z.object({
	label: z.string().min(1).describe("Display label for the option."),
	value: z.string().optional().describe("Optional stable machine-readable value; defaults to label."),
	description: z.string().optional().describe("Optional extra detail shown below the option."),
});

function makeQuestionId(): string {
	return `q_${randomBytes(6).toString("hex")}`;
}

function formatOptionsForCli(q: QuestionData): string {
	if (q.mode === "text") {
		return "(Free-response question: write your answer and reasoning, then submit via submit_answer.)";
	}
	const lines = q.options.map((opt, idx) => {
		const letter = optionLetterAt(idx + 1) ?? String(idx + 1);
		const desc = opt.description ? ` — ${opt.description}` : "";
		return `  ${letter}. ${opt.label}${desc} (value: "${opt.value}")`;
	});
	if (q.kind === "quiz") {
		lines.push("  ?. I don't know (pass dontKnow: true)");
	} else if (q.kind === "ask") {
		lines.push('  Other: pass other: "<custom text>"');
	}
	return lines.join("\n");
}

export function buildPublicQuestionPayload(
	sessionId: string,
	tool: QuestionToolName,
	phase: "probe" | "teach",
	q: QuestionData,
	nodeId?: string,
) {
	return {
		sessionId,
		questionId: q.id,
		tool,
		phase,
		...(nodeId ? { nodeId } : {}),
		...(q.questionType ? { questionType: q.questionType } : {}),
		needsReveal: false as const,
		kind: q.kind,
		mode: q.mode,
		question: q.question,
		...(q.context ? { details: q.context } : {}),
		options: q.options.map((o, idx) => ({
			index: idx + 1,
			letter: optionLetterAt(idx + 1),
			label: o.label,
			value: o.value,
			...(o.description ? { description: o.description } : {}),
		})),
		status: "pending" as const,
	};
}

export function buildAnsweredQuestionPayload(sessionId: string, record: AnsweredQuestionRecord) {
	const q = record.questionData;
	const ans = record.answer;
	const phase: "probe" | "teach" =
		record.phase ?? (record.tool === "probe" || record.tool === "recall" ? "probe" : "teach");
	const options = q
		? q.options.map((o, idx) => ({
				index: idx + 1,
				letter: optionLetterAt(idx + 1),
				label: o.label,
				value: o.value,
				...(o.description ? { description: o.description } : {}),
			}))
		: (ans.options ?? []).map((o) => ({
				index: o.index,
				letter: optionLetterAt(o.index),
				label: o.label,
				value: o.label,
			}));
	const mode: QuestionData["mode"] =
		q?.mode ?? (options.length > 0 ? "single-select" : "text");
	const questionType = q?.questionType ?? ans.questionType;
	const modelSummary = compactAnswerForModel(ans);

	return {
		sessionId,
		questionId: record.id,
		tool: record.tool,
		phase,
		...(record.nodeId ? { nodeId: record.nodeId } : {}),
		...(questionType ? { questionType } : {}),
		needsReveal: false as const,
		kind: q?.kind ?? ans.kind,
		mode,
		question: q?.question ?? ans.questionText,
		...(q?.context ? { details: q.context } : {}),
		options,
		status: "answered" as const,
		answer: modelSummary,
		...(ans.correct !== undefined ? { correct: ans.correct } : {}),
		...(ans.correctIndices ? { correctIndices: ans.correctIndices } : {}),
		...(ans.explanation ? { explanation: ans.explanation } : {}),
		...(ans.committed ? { committedAnswer: ans.committed } : {}),
	};
}

function dismissPendingIfPresent(session: SessionRecord): {
	session: SessionRecord;
	dismissedId?: string;
} {
	const prev: PendingQuestionState | undefined = session.pendingQuestion;
	if (!prev) return { session };
	const dismissed = dismissedAnswer(prev.data.kind, prev.data.question);
	const record: AnsweredQuestionRecord = {
		id: prev.id,
		tool: prev.tool,
		phase: prev.phase,
		...(prev.nodeId ? { nodeId: prev.nodeId } : {}),
		questionData: prev.data,
		answer: dismissed,
	};
	return {
		session: {
			...session,
			pendingQuestion: undefined,
			answeredQuestions: [...session.answeredQuestions, record],
		},
		dismissedId: prev.id,
	};
}

export function registerTeachingTools(server: McpServer, ctx: McpServerContext): void {
	const graphNodeIdsField = z
		.preprocess(healJson(), z.array(z.string().min(1)))
		.optional()
		.describe("Optional knowledge-graph proposition IDs (`n_...`) or names linked to this question for automatic BKT/FSRS tracking.");

	const selectToolInput = z.object({
		sessionId: z.string().min(1).describe("The sessionId returned by session_start."),
		question: z.string().min(1).describe("The single multiple-choice question to ask."),
		options: z.preprocess(healJson(), z.array(quizOptionSchema).min(2)).describe(
			"2 or more answer options. Never add 'I don't know' — the card adds it automatically.",
		),
		multiSelect: z
			.preprocess(healBoolean, z.boolean())
			.optional()
			.describe("True if multiple options are correct and all must be selected."),
		explanation: z.string().min(1).describe(
			"REQUIRED. Explanation revealed AFTER the learner answers. Written before correctAnswer so reasoning leads commitment.",
		),
		correctAnswer: z
			.preprocess(healCorrectAnswer, z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]))
			.describe("REQUIRED. Exact option value (or array for multiSelect) of the correct option(s)."),
		details: z.string().optional().describe("Optional extra context shown below the question."),
		graphNodeIds: graphNodeIdsField,
	});

	const teachSelectToolInput = z.object({
		sessionId: z.string().min(1).describe("The sessionId returned by session_start."),
		type: z
			.preprocess(healEnum(["predict", "check"]), z.enum(["predict", "check"]))
			.describe("REQUIRED role: predict (posed BEFORE teaching the step) or check (posed AFTER teaching the step)."),
		nodeId: z.string().min(1).describe("REQUIRED plan node slug from plan_init."),
		question: z.string().min(1).describe("The single multiple-choice question to ask."),
		options: z.preprocess(healJson(), z.array(quizOptionSchema).min(2)),
		multiSelect: z.preprocess(healBoolean, z.boolean()).optional(),
		explanation: z.string().min(1),
		correctAnswer: z.preprocess(
			healCorrectAnswer,
			z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
		),
		details: z.string().optional(),
		graphNodeIds: graphNodeIdsField,
	});

	const recallToolInput = z.object({
		sessionId: z.string().min(1).describe("The sessionId returned by session_start."),
		question: z.string().min(1).describe("The single free-response question to ask."),
		correctAnswer: z.string().min(1).describe("REQUIRED. Committed full correct answer with reasoning, hidden until answered."),
		details: z.string().optional(),
		graphNodeIds: graphNodeIdsField,
	});

	const teachExplainToolInput = z.object({
		sessionId: z.string().min(1).describe("The sessionId returned by session_start."),
		type: z
			.preprocess(healEnum(["predict", "check"]), z.enum(["predict", "check"]))
			.describe("REQUIRED role: predict or check."),
		nodeId: z.string().min(1).describe("REQUIRED plan node slug from plan_init."),
		question: z.string().min(1).describe("The single free-response question to ask."),
		correctAnswer: z.string().min(1).describe("REQUIRED. Committed full correct answer with reasoning, hidden until answered."),
		details: z.string().optional(),
		graphNodeIds: graphNodeIdsField,
	});

	const askUserQuestionInput = z.object({
		sessionId: z.string().min(1).describe("The sessionId returned by session_start."),
		question: z.string().min(1).describe("The ungraded preference, goal, or clarification question to ask the learner."),
		details: z.string().optional().describe("Optional extra context shown below the question."),
		options: z
			.preprocess(healJson(), z.array(askOptionSchema).min(1))
			.optional()
			.describe("Optional list of choices; omit for a free-text question. An 'Other' option is added automatically."),
		multiSelect: z
			.preprocess(healBoolean, z.boolean())
			.optional()
			.describe("True if the learner may select multiple options."),
	});

	function poseQuestion(params: {
		sessionId: string;
		tool: QuestionToolName;
		phase: "probe" | "teach";
		question: string;
		details?: string;
		options?: Array<{ label: string; value?: string; description?: string }>;
		multiSelect?: boolean;
		correctAnswer?: string | string[];
		explanation?: string;
		nodeId?: string;
		graphNodeIds?: string[];
		questionType?: "predict" | "check";
	}) {
		const rawSession = ctx.sessionStore.getSession(params.sessionId);
		if (!rawSession) {
			return { isError: true, content: [{ type: "text" as const, text: `Session not found: ${params.sessionId}` }] };
		}
		if (rawSession.kind !== "teaching") {
			return { isError: true, content: [{ type: "text" as const, text: `Session ${params.sessionId} is a practice session, not a teaching session.` }] };
		}
		if (params.tool !== "ask_user_question") {
			if (params.phase === "probe" && rawSession.phase !== "probing") {
				return { isError: true, content: [{ type: "text" as const, text: `Probe has already concluded (current phase: ${rawSession.phase}).` }] };
			}
			if (params.phase === "teach" && !rawSession.tree) {
				return { isError: true, content: [{ type: "text" as const, text: "Call plan_init first to create the lesson plan before quizzing." }] };
			}
		}

		if (params.nodeId !== undefined) {
			const validIds = rawSession.tree?.nodes.map((n) => n.id) ?? [];
			if (!validIds.includes(params.nodeId)) {
				return {
					isError: true,
					content: [
						{
							type: "text" as const,
							text: `Unknown nodeId "${params.nodeId}". Valid nodeIds in the current plan: ${validIds.join(", ")}.`,
						},
					],
				};
			}
		}

		let normalizedGraphNodeIds: string[] | undefined;
		if (params.graphNodeIds && params.graphNodeIds.length > 0) {
			const { resolvedIds, unknown } = resolveGraphNodeRefs(ctx, params.graphNodeIds);
			if (unknown.length > 0) {
				return {
					isError: true,
					content: [
						{
							type: "text" as const,
							text: `Unknown graphNodeIds ${JSON.stringify(unknown)} — omit graphNodeIds if not yet in the knowledge graph.`,
						},
					],
				};
			}
			normalizedGraphNodeIds = resolvedIds;
		}

		const id = makeQuestionId();
		let qData: QuestionData;
		if (params.tool === "ask_user_question") {
			if (params.options && params.options.length > 0) {
				const problems = askOptionProblems(params.options);
				if (problems.length > 0) {
					return { isError: true, content: [{ type: "text" as const, text: problems.join("\n") }] };
				}
				const multi = params.multiSelect === true;
				const { options } = questionDisplayOptions(params.options, "ask", multi, id);
				qData = {
					id,
					kind: "ask",
					question: params.question,
					...(params.details ? { context: params.details } : {}),
					mode: multi ? "multi-select" : "single-select",
					options,
					createdAt: new Date().toISOString(),
				};
			} else {
				qData = {
					id,
					kind: "ask",
					question: params.question,
					...(params.details ? { context: params.details } : {}),
					mode: "text",
					options: normalizeOptions(undefined),
					createdAt: new Date().toISOString(),
				};
			}
		} else if (params.options) {
			const problems = quizInputProblems({
				options: params.options,
				correctAnswer: params.correctAnswer ?? "",
				multiSelect: params.multiSelect,
			});
			if (problems.length > 0) {
				return { isError: true, content: [{ type: "text" as const, text: problems.join("\n") }] };
			}
			const multi = params.multiSelect === true;
			const { options, optionOrder } = questionDisplayOptions(params.options, "quiz", multi, id);
			const resolved = resolveCorrect(params.correctAnswer ?? "", options);
			if (resolved.error) {
				return { isError: true, content: [{ type: "text" as const, text: resolved.error }] };
			}
			qData = {
				id,
				kind: "quiz",
				...(params.questionType ? { questionType: params.questionType } : {}),
				question: params.question,
				...(params.details ? { context: params.details } : {}),
				mode: multi ? "multi-select" : "single-select",
				options,
				...(optionOrder ? { optionOrder } : {}),
				correctIndices: resolved.indices,
				explanation: params.explanation,
				createdAt: new Date().toISOString(),
			};
		} else {
			const answerStr = Array.isArray(params.correctAnswer)
				? params.correctAnswer.join(", ")
				: (params.correctAnswer ?? "");
			const problems = explainInputProblems({ correctAnswer: answerStr });
			if (problems.length > 0) {
				return { isError: true, content: [{ type: "text" as const, text: problems.join("\n") }] };
			}
			qData = {
				id,
				kind: "explain",
				...(params.questionType ? { questionType: params.questionType } : {}),
				question: params.question,
				...(params.details ? { context: params.details } : {}),
				mode: "text",
				options: normalizeOptions(undefined),
				committedAnswer: answerStr,
				createdAt: new Date().toISOString(),
			};
		}

		// Auto-dismiss any stale pendingQuestion instead of blocking the session.
		const { session, dismissedId } = dismissPendingIfPresent(rawSession);

		const effectivePhase: "probe" | "teach" =
			params.tool === "ask_user_question"
				? session.phase === "probing"
					? "probe"
					: "teach"
				: params.phase;

		const nextNodeHistory = params.nodeId ? [...session.nodeHistory, params.nodeId] : session.nodeHistory;
		const nextPhase =
			params.tool !== "ask_user_question" && params.phase === "teach" ? "teaching" : session.phase;
		ctx.sessionStore.saveSession({
			...session,
			phase: nextPhase,
			nodeHistory: nextNodeHistory,
			pendingQuestion: {
				id,
				tool: params.tool,
				phase: effectivePhase,
				...(params.nodeId ? { nodeId: params.nodeId } : {}),
				...(normalizedGraphNodeIds ? { graphNodeIds: normalizedGraphNodeIds } : {}),
				data: qData,
			},
		});

		const publicPayload = buildPublicQuestionPayload(params.sessionId, params.tool, effectivePhase, qData, params.nodeId);
		const cliLines = [
			...(dismissedId
				? [`(Note: previous unanswered question ${dismissedId} was automatically marked as skipped.)`]
				: []),
			`[${params.tool.toUpperCase()}${params.questionType ? ` · ${params.questionType}` : ""}${params.nodeId ? ` · node:${params.nodeId}` : ""}] (questionId: ${id})`,
			params.question,
			...(params.details ? [`Details: ${params.details}`] : []),
			formatOptionsForCli(qData),
			"",
			"STOP HERE and wait for the learner's response. Do NOT reveal the answer or pose another question yet.",
		];

		return {
			content: [{ type: "text" as const, text: cliLines.join("\n") }],
			structuredContent: publicPayload,
		};
	}

	const probeExample = JSON.stringify({ sessionId: "ses_example", ...quizExampleBody }, null, 2);
	const teachExample = JSON.stringify(
		{ sessionId: "ses_example", type: "check", nodeId: "chain-rule", ...quizExampleBody },
		null,
		2,
	);

	registerUiTool(
		server,
		"probe",
		{
			title: "Probe Question (Multiple Choice)",
			description:
				"Pose one multiple-choice diagnostic question during the probing phase to measure the learner's floor and ceiling. " +
				"Stop your turn after calling this tool and wait for the learner's answer.\n" +
				"Example arguments — copy the escaping exactly: inside JSON strings a LaTeX backslash is \\\\ and a newline is \\n.\n```json\n" +
				probeExample +
				"\n```",
			inputSchema: selectToolInput,
			_meta: { ui: { resourceUri: UI_URIS.questionCard } },
		},
		async (args) =>
			poseQuestion({
				sessionId: args.sessionId,
				tool: "probe",
				phase: "probe",
				question: args.question,
				details: args.details,
				options: args.options,
				multiSelect: args.multiSelect,
				correctAnswer: args.correctAnswer,
				explanation: args.explanation,
				graphNodeIds: args.graphNodeIds,
			}),
	);

	registerUiTool(
		server,
		"recall",
		{
			title: "Probe Recall (Free Response)",
			description:
				"Pose one free-response diagnostic question during the probing phase. Commit the full correctAnswer before posing. " +
				"Stop your turn after calling this tool and wait for the learner's answer.",
			inputSchema: recallToolInput,
			_meta: { ui: { resourceUri: UI_URIS.questionCard } },
		},
		async (args) =>
			poseQuestion({
				sessionId: args.sessionId,
				tool: "recall",
				phase: "probe",
				question: args.question,
				details: args.details,
				correctAnswer: args.correctAnswer,
				graphNodeIds: args.graphNodeIds,
			}),
	);

	registerUiTool(
		server,
		"ask_user_question",
		{
			title: "Ask Ungraded Question",
			description:
				"Ask the learner an ungraded question (goals, preferences, pacing, or clarification) with optional multiple-choice options " +
				"(plus automatic 'Other') or free text. Allowed in any phase of a teaching session. " +
				"Stop your turn after calling this tool and wait for the learner's answer.",
			inputSchema: askUserQuestionInput,
			_meta: { ui: { resourceUri: UI_URIS.questionCard } },
		},
		async (args) =>
			poseQuestion({
				sessionId: args.sessionId,
				tool: "ask_user_question",
				phase: "probe",
				question: args.question,
				details: args.details,
				options: args.options,
				multiSelect: args.multiSelect,
			}),
	);

	server.registerTool(
		"probe_done",
		{
			title: "Conclude Probing Phase",
			description:
				"Conclude probing once the learner's goal and understanding bounds are established. " +
				"If a question is still pending, it is automatically marked as skipped. Transitions the session to `planning`.",
			inputSchema: z.object({
				sessionId: z.string().min(1),
				assessment: z.preprocess(
					healJson(),
					z.object({
						strands: z
							.array(
								z.object({
									strand: z.string().min(1).describe("Dependency strand name."),
									assessment: z.string().min(1).describe("What the learner reliably reasons from and where reasoning ran out."),
								}),
							)
							.min(1),
						summary: z.string().optional().describe("Overall synthesis: goal and where teaching should start."),
					}),
				),
			}),
		},
		async ({ sessionId, assessment }) => {
			const rawSession = ctx.sessionStore.getSession(sessionId);
			if (!rawSession) {
				return { isError: true, content: [{ type: "text", text: `Session not found: ${sessionId}` }] };
			}
			if (rawSession.kind !== "teaching") {
				return { isError: true, content: [{ type: "text", text: `Session ${sessionId} is not a teaching session.` }] };
			}
			if (rawSession.probeAssessment) {
				return {
					isError: true,
					content: [{ type: "text" as const, text: "The probe is already concluded — probe_done fires exactly once." }],
				};
			}

			const { session, dismissedId } = dismissPendingIfPresent(rawSession);

			ctx.sessionStore.saveSession({
				...session,
				phase: "planning",
				probeAssessment: assessment,
			});

			const note = dismissedId
				? `(Note: previous unanswered question ${dismissedId} was automatically marked as skipped.)\n`
				: "";

			return {
				content: [{ type: "text" as const, text: `${note}${PROBE_DONE_ACK_TEXT}` }],
				structuredContent: { ok: true, sessionId, phase: "planning" },
			};
		},
	);

	registerUiTool(
		server,
		"plan_init",
		{
			title: "Initialize or Update Lesson Plan",
			description:
				"Write or rewrite the session's dependency map as a Mermaid graph block (`graph TD ...`). " +
				"Node IDs must be lowercase slugs (a-z, 0-9, hyphens/underscores). Every quiz/explain call tags one of these nodeIds.",
			inputSchema: z.object({
				sessionId: z.string().min(1),
				mermaid: z.string().min(1).describe("Mermaid graph TD block, e.g.:\ngraph TD\n  a[First Idea] --> b[Second Idea]"),
			}),
			_meta: {
				ui: { resourceUri: UI_URIS.planPanel },
				"com.google.antigravity/ui": {
					entrypoints: [{ type: "aux_pane", title: "Lesson Plan" }],
				},
			},
		},
		async ({ sessionId, mermaid }) => {
			const session = ctx.sessionStore.getSession(sessionId);
			if (!session) {
				return { isError: true, content: [{ type: "text", text: `Session not found: ${sessionId}` }] };
			}
			if (session.kind !== "teaching") {
				return { isError: true, content: [{ type: "text", text: `Session ${sessionId} is not a teaching session.` }] };
			}
			if (session.phase === "probing") {
				return { isError: true, content: [{ type: "text", text: "Conclude probing with probe_done before calling plan_init." }] };
			}
			const parsed = parseMermaidPlan(mermaid);
			if (!parsed.ok || !parsed.plan) {
				return { isError: true, content: [{ type: "text", text: parsed.problems.join("\n") }] };
			}
			try {
				const nextTree = createTree(parsed.plan.nodes, parsed.plan.edges);
				const bumpedTree = session.tree ? { ...nextTree, version: session.tree.version + 1 } : nextTree;
				const saved = ctx.sessionStore.saveSession({
					...session,
					tree: bumpedTree,
				});
				const derived = derivePlanStatusesFromNodeIds(bumpedTree, saved.nodeHistory);
				const cov = computeSessionCoverage(saved, ctx.graphStore);
				return {
					content: [
						{
							type: "text",
							text: JSON.stringify({
								ok: true,
								nodeIds: bumpedTree.nodes.map((n) => n.id),
								reminder: PLAN_NODE_IDS_REMINDER,
							}),
						},
					],
					structuredContent: {
						sessionId,
						title: saved.title,
						tree: bumpedTree,
						current: derived.current,
						visited: [...derived.visited],
						nodes: bumpedTree.nodes.map((n) => ({
							id: n.id,
							title: n.title,
							status: derivedNodeStatus(derived, n.id),
						})),
						coverage: {
							coveredSteps: cov.coveredSteps,
							uncoveredSteps: cov.uncoveredSteps,
							uncoveredTokens: cov.uncoveredTokens,
							shouldExtractMilestone: cov.shouldExtractMilestone,
						},
					},
				};
			} catch (err) {
				if (err instanceof PlanTreeError) {
					return { isError: true, content: [{ type: "text", text: err.message }] };
				}
				throw err;
			}
		},
	);

	registerUiTool(
		server,
		"quiz",
		{
			title: "Teach Question (Multiple Choice)",
			description:
				"Pose one multiple-choice prediction or understanding check during the teaching phase, tagged with `type` (`predict` | `check`) and `nodeId`. " +
				"Stop your turn after calling this tool and wait for the learner's answer.\n" +
				"Example arguments — copy the escaping exactly: inside JSON strings a LaTeX backslash is \\\\ and a newline is \\n.\n```json\n" +
				teachExample +
				"\n``` The example's nodeId is illustrative — copy an exact id from this session's plan_init.",
			inputSchema: teachSelectToolInput,
			_meta: { ui: { resourceUri: UI_URIS.questionCard } },
		},
		async (args) =>
			poseQuestion({
				sessionId: args.sessionId,
				tool: "quiz",
				phase: "teach",
				question: args.question,
				details: args.details,
				options: args.options,
				multiSelect: args.multiSelect,
				correctAnswer: args.correctAnswer,
				explanation: args.explanation,
				nodeId: args.nodeId,
				graphNodeIds: args.graphNodeIds,
				questionType: args.type,
			}),
	);

	registerUiTool(
		server,
		"explain",
		{
			title: "Teach Question (Free Recall)",
			description:
				"Pose one free-recall prediction or understanding check during the teaching phase, tagged with `type` (`predict` | `check`) and `nodeId`. " +
				"Commit the full correctAnswer before posing. Stop your turn after calling this tool and wait for the learner's answer.",
			inputSchema: teachExplainToolInput,
			_meta: { ui: { resourceUri: UI_URIS.questionCard } },
		},
		async (args) =>
			poseQuestion({
				sessionId: args.sessionId,
				tool: "explain",
				phase: "teach",
				question: args.question,
				details: args.details,
				correctAnswer: args.correctAnswer,
				nodeId: args.nodeId,
				graphNodeIds: args.graphNodeIds,
				questionType: args.type,
			}),
	);

	server.registerTool(
		"submit_answer",
		{
			title: "Submit Answer to Pending Question",
			description:
				"Record and grade the learner's answer (with optional thinking-out-loud, readingThinking, confidence 0-100, or custom `other` option) for the active pending question.",
			inputSchema: z.object({
				sessionId: z.string().min(1),
				questionId: z.string().optional().describe("Optional check against the currently pending questionId."),
				values: z.preprocess(healJson(), z.array(z.string())).optional().describe("Selected option value(s) for multiple choice."),
				choiceLetters: z
					.preprocess(healJson(), z.array(z.string()))
					.optional()
					.describe("Optional convenience letters (A, B, ...) or 1-based numbers for CLI answers."),
				other: z.string().optional().describe("Custom 'Other' answer text for ask_user_question."),
				text: z.string().optional().describe("Free-text answer for recall/explain/ask questions."),
				dontKnow: z.preprocess(healBoolean, z.boolean()).optional().describe("True if the learner chose 'I don't know'."),
				dismissed: z.preprocess(healBoolean, z.boolean()).optional().describe("True if the learner skipped/dismissed the question."),
				confidence: z
					.preprocess(healNumber, z.number().min(0).max(100))
					.optional()
					.describe("Confidence percentage (0-100) for quiz picks."),
				thinking: z.string().optional().describe("Learner's think-out-loud reasoning on the question."),
				readingThinking: z.string().optional().describe("Learner's thoughts while reading the preceding teaching prose."),
			}),
		},
		async (args) => {
			const session = ctx.sessionStore.getSession(args.sessionId);
			if (!session) {
				return { isError: true, content: [{ type: "text", text: `Session not found: ${args.sessionId}` }] };
			}
			const pending = session.pendingQuestion;
			if (!pending) {
				return {
					isError: true,
					content: [{ type: "text", text: "No pending question in this session." }],
				};
			}
			if (args.questionId && args.questionId !== pending.id) {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `Question "${args.questionId}" is no longer pending (current pending: "${pending.id}").`,
						},
					],
				};
			}

			let answerData;
			if (args.dismissed) {
				answerData = dismissedAnswer(pending.data.kind, pending.data.question);
			} else {
				let values = args.values;
				if ((!values || values.length === 0) && args.choiceLetters && args.choiceLetters.length > 0) {
					const resolvedVals: string[] = [];
					for (const token of args.choiceLetters) {
						const clean = token.trim().toUpperCase();
						const idxFromLetter =
							clean.length === 1 && clean >= "A" && clean <= "Z"
								? clean.charCodeAt(0) - 65
								: Number.parseInt(clean, 10) - 1;
						const opt = Number.isInteger(idxFromLetter) ? pending.data.options[idxFromLetter] : undefined;
						if (opt) resolvedVals.push(opt.value);
					}
					values = resolvedVals;
				}
				answerData = buildAnswer(
					pending.data,
					{
						dontKnow: args.dontKnow,
						values,
						other: args.other,
						text: args.text,
						thinking: args.thinking,
						readingThinking: args.readingThinking,
						confidence: args.confidence,
					},
					pending.tool,
				);
			}

			const answeredRecord: AnsweredQuestionRecord = {
				id: pending.id,
				tool: pending.tool,
				phase: pending.phase,
				...(pending.nodeId ? { nodeId: pending.nodeId } : {}),
				...(pending.graphNodeIds ? { graphNodeIds: pending.graphNodeIds } : {}),
				questionData: pending.data,
				answer: answerData,
			};

			const savedSession = ctx.sessionStore.saveSession({
				...session,
				pendingQuestion: undefined,
				answeredQuestions: [...session.answeredQuestions, answeredRecord],
			});

			const calibrationSignal =
				!answerData.dismissed && answerData.kind === "quiz"
					? classifyConfidenceSignal({
							correct: answerData.correct,
							dontKnow: answerData.dontKnow,
							confidence: answerData.confidence,
						})
					: undefined;

			let cognitiveDeltas: NodeUpdateDelta[] = [];
			if (
				!answerData.dismissed &&
				answerData.kind === "quiz" &&
				pending.graphNodeIds &&
				pending.graphNodeIds.length > 0
			) {
				const derived = deriveRatingFromQuiz({
					correct: Boolean(answerData.correct),
					dontKnow: answerData.dontKnow,
					confidence: answerData.confidence,
				});
				const res = recordEvidenceEvents(
					ctx,
					pending.graphNodeIds.map((gid) => ({
						nodeId: gid,
						source: pending.tool === "probe" ? ("probe" as const) : ("quiz" as const),
						outcome: derived.outcome,
						rating: derived.rating,
						at: answerData.answeredAt,
						confidence: answerData.confidence,
						mode: pending.data.questionType ?? (pending.tool === "probe" ? "probe" : "check"),
						sessionId: session.id,
						itemId: pending.id,
						surfaceSummary: pending.data.question,
					})),
					answerData.answeredAt,
				);
				cognitiveDeltas = res.deltas;
			}

			const cov = computeSessionCoverage(savedSession, ctx.graphStore);
			const modelSummary = compactAnswerForModel(answerData);
			const revealedPayload = {
				...buildAnsweredQuestionPayload(session.id, answeredRecord),
				...(calibrationSignal ? { calibrationSignal } : {}),
				...(cognitiveDeltas.length > 0 ? { cognitiveDeltas } : {}),
				coverage: {
					coveredSteps: cov.coveredSteps,
					uncoveredSteps: cov.uncoveredSteps,
					uncoveredTokens: cov.uncoveredTokens,
					shouldExtractMilestone: cov.shouldExtractMilestone,
				},
			};

			const cogText = formatDeltasForModel(cognitiveDeltas);
			const lines = [
				`Answer recorded for ${pending.tool} (${pending.id}): ${JSON.stringify(modelSummary)}`,
				...(answerData.explanation ? [`Committed explanation: ${answerData.explanation}`] : []),
				...(answerData.committed ? [`Committed answer: ${answerData.committed}`] : []),
				...(calibrationSignal?.message ? [`[Confidence Calibration] ${calibrationSignal.message}`] : []),
				...(cogText ? [cogText] : []),
				...(cov.shouldExtractMilestone
					? [
							`[Knowledge Graph Milestone] ${cov.uncoveredSteps} uncovered teaching step(s) (~${cov.uncoveredTokens} tokens) are ready to extract via graph-extractor -> graph-auditor -> graph_merge_findings.`,
						]
					: []),
			];

			return {
				content: [{ type: "text", text: lines.join("\n") }],
				structuredContent: revealedPayload,
			};
		},
	);
}
