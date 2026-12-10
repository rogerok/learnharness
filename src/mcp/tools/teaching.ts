import { randomBytes } from "node:crypto";
import { registerUiTool } from "../ui/register.ts";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { derivePlanStatusesFromNodeIds, derivedNodeStatus } from "../../core/contracts/plan.ts";
import { PROBE_DONE_ACK_TEXT } from "../../core/contracts/probe.ts";
import { parseMermaidPlan } from "../../core/mermaid-plan.ts";
import { createTree, PlanTreeError } from "../../core/plan-tree.ts";
import {
	buildAnswer,
	compactAnswerForModel,
	dismissedAnswer,
	explainInputProblems,
	normalizeOptions,
	optionLetterAt,
	questionDisplayOptions,
	questionNeedsReveal,
	quizInputProblems,
	resolveCorrect,
	type QuestionData,
} from "../../core/question-core.ts";
import type { McpServerContext } from "../context.ts";
import { UI_URIS } from "../ui/uris.ts";

const PLAN_NODE_IDS_REMINDER =
	"These are the plan's node ids — the only valid nodeId values for every quiz and explain call from here on. Reference them exactly.";

const quizOptionSchema = z.object({
	label: z.string().min(1).describe("Display label for the answer option — a bare claim, no reasoning."),
	value: z.string().optional().describe("Optional stable machine-readable value; defaults to label."),
});

function parseOptionsArg(raw: unknown) {
	if (typeof raw === "string") {
		try {
			return JSON.parse(raw);
		} catch {
			return raw;
		}
	}
	return raw;
}

function parseCorrectAnswerArg(raw: unknown) {
	if (typeof raw === "string") {
		const t = raw.trim();
		if (t.startsWith("[") && t.endsWith("]")) {
			try {
				const parsed = JSON.parse(t);
				if (Array.isArray(parsed)) return parsed;
			} catch {
				// treat as literal string
			}
		}
	}
	return raw;
}

function makeQuestionId(): string {
	return `q_${randomBytes(6).toString("hex")}`;
}

function formatOptionsForCli(q: QuestionData): string {
	if (q.mode === "text") {
		return "(Free-response question: write your answer and reasoning, then submit via submit_answer.)";
	}
	const lines = q.options.map((opt, idx) => {
		const letter = optionLetterAt(idx + 1) ?? String(idx + 1);
		return `  ${letter}. ${opt.label} (value: "${opt.value}")`;
	});
	lines.push("  ?. I don't know (pass dontKnow: true)");
	return lines.join("\n");
}

function buildPublicQuestionPayload(
	sessionId: string,
	tool: "probe" | "recall" | "quiz" | "explain",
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
		needsReveal: questionNeedsReveal(tool, { type: q.questionType }, phase),
		kind: q.kind,
		mode: q.mode,
		question: q.question,
		...(q.context ? { details: q.context } : {}),
		options: q.options.map((o, idx) => ({
			index: idx + 1,
			letter: optionLetterAt(idx + 1),
			label: o.label,
			value: o.value,
		})),
		status: "pending" as const,
	};
}

export function registerTeachingTools(server: McpServer, ctx: McpServerContext): void {
	const selectToolInput = z.object({
		sessionId: z.string().min(1).describe("The sessionId returned by session_start."),
		question: z.string().min(1).describe("The single multiple-choice question to ask."),
		options: z.preprocess(parseOptionsArg, z.array(quizOptionSchema).min(2)).describe(
			"2 or more answer options. Never add 'I don't know' — the card adds it automatically.",
		),
		multiSelect: z.boolean().optional().describe("True if multiple options are correct and all must be selected."),
		explanation: z.string().min(1).describe(
			"REQUIRED. Explanation revealed AFTER the learner answers. Written before correctAnswer so reasoning leads commitment.",
		),
		correctAnswer: z.preprocess(
			parseCorrectAnswerArg,
			z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
		).describe("REQUIRED. Exact option value (or array for multiSelect) of the correct option(s)."),
		details: z.string().optional().describe("Optional extra context shown below the question."),
	});

	const teachSelectToolInput = z.object({
		sessionId: z.string().min(1).describe("The sessionId returned by session_start."),
		type: z.enum(["predict", "check"]).describe(
			"REQUIRED role: predict (posed BEFORE teaching the step, opens immediately) or check (posed AFTER teaching, arrives behind Check your understanding reveal).",
		),
		nodeId: z.string().min(1).describe("REQUIRED plan node slug from plan_init."),
		question: z.string().min(1).describe("The single multiple-choice question to ask."),
		options: z.preprocess(parseOptionsArg, z.array(quizOptionSchema).min(2)),
		multiSelect: z.boolean().optional(),
		explanation: z.string().min(1),
		correctAnswer: z.preprocess(
			parseCorrectAnswerArg,
			z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
		),
		details: z.string().optional(),
	});

	const recallToolInput = z.object({
		sessionId: z.string().min(1).describe("The sessionId returned by session_start."),
		question: z.string().min(1).describe("The single free-response question to ask."),
		correctAnswer: z.string().min(1).describe("REQUIRED. Committed full correct answer with reasoning, hidden until answered."),
		details: z.string().optional(),
	});

	const teachExplainToolInput = z.object({
		sessionId: z.string().min(1).describe("The sessionId returned by session_start."),
		type: z.enum(["predict", "check"]).describe("REQUIRED role: predict or check."),
		nodeId: z.string().min(1).describe("REQUIRED plan node slug from plan_init."),
		question: z.string().min(1).describe("The single free-response question to ask."),
		correctAnswer: z.string().min(1).describe("REQUIRED. Committed full correct answer with reasoning, hidden until answered."),
		details: z.string().optional(),
	});

	function poseQuestion(params: {
		sessionId: string;
		tool: "probe" | "recall" | "quiz" | "explain";
		phase: "probe" | "teach";
		question: string;
		details?: string;
		options?: Array<{ label: string; value?: string }>;
		multiSelect?: boolean;
		correctAnswer: string | string[];
		explanation?: string;
		nodeId?: string;
		questionType?: "predict" | "check";
	}) {
		const session = ctx.sessionStore.getSession(params.sessionId);
		if (!session) {
			return { isError: true, content: [{ type: "text" as const, text: `Session not found: ${params.sessionId}` }] };
		}
		if (session.kind !== "teaching") {
			return { isError: true, content: [{ type: "text" as const, text: `Session ${params.sessionId} is a practice session, not a teaching session.` }] };
		}
		if (params.phase === "probe" && session.phase !== "probing") {
			return { isError: true, content: [{ type: "text" as const, text: `Probe has already concluded (current phase: ${session.phase}).` }] };
		}
		if (params.phase === "teach" && !session.tree) {
			return { isError: true, content: [{ type: "text" as const, text: "Call plan_init first to create the lesson plan before quizzing." }] };
		}
		if (session.pendingQuestion) {
			return {
				isError: true,
				content: [
					{
						type: "text" as const,
						text: `Question "${session.pendingQuestion.id}" is still pending. Wait for the learner to answer via submit_answer before posing another.`,
					},
				],
			};
		}

		if (params.nodeId !== undefined) {
			const validIds = session.tree?.nodes.map((n) => n.id) ?? [];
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

		const id = makeQuestionId();
		let qData: QuestionData;
		if (params.options) {
			const problems = quizInputProblems({
				options: params.options,
				correctAnswer: params.correctAnswer,
				multiSelect: params.multiSelect,
			});
			if (problems.length > 0) {
				return { isError: true, content: [{ type: "text" as const, text: problems.join("\n") }] };
			}
			const multi = params.multiSelect === true;
			const { options, optionOrder } = questionDisplayOptions(params.options, "quiz", multi, id);
			const resolved = resolveCorrect(params.correctAnswer, options);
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
				: params.correctAnswer;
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

		const nextNodeHistory = params.nodeId ? [...session.nodeHistory, params.nodeId] : session.nodeHistory;
		const nextPhase = params.phase === "teach" ? "teaching" : session.phase;
		ctx.sessionStore.saveSession({
			...session,
			phase: nextPhase,
			nodeHistory: nextNodeHistory,
			pendingQuestion: {
				id,
				tool: params.tool,
				phase: params.phase,
				...(params.nodeId ? { nodeId: params.nodeId } : {}),
				data: qData,
			},
		});

		const publicPayload = buildPublicQuestionPayload(params.sessionId, params.tool, params.phase, qData, params.nodeId);
		const cliLines = [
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

	registerUiTool(
		server,
		"probe",
		{
			title: "Probe Question (Multiple Choice)",
			description:
				"Pose one multiple-choice diagnostic question during the probing phase to measure the learner's floor and ceiling. " +
				"Stop your turn after calling this tool and wait for the learner's answer.",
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
			}),
	);

	server.registerTool(
		"probe_done",
		{
			title: "Conclude Probing Phase",
			description:
				"Conclude probing once the learner's goal and understanding bounds are established. " +
				"Refused if a question is still pending or if probing already concluded. Transitions the session to `planning`.",
			inputSchema: z.object({
				sessionId: z.string().min(1),
				assessment: z.object({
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
			}),
		},
		async ({ sessionId, assessment }) => {
			const session = ctx.sessionStore.getSession(sessionId);
			if (!session) {
				return { isError: true, content: [{ type: "text", text: `Session not found: ${sessionId}` }] };
			}
			if (session.kind !== "teaching") {
				return { isError: true, content: [{ type: "text", text: `Session ${sessionId} is not a teaching session.` }] };
			}
			if (session.pendingQuestion) {
				return {
					isError: true,
					content: [
						{
							type: "text" as const,
							text: "A question is still open — resolve it before concluding the probe. probe_done only fires with no question outstanding.",
						},
					],
				};
			}
			if (session.probeAssessment) {
				return {
					isError: true,
					content: [{ type: "text" as const, text: "The probe is already concluded — probe_done fires exactly once." }],
				};
			}

			ctx.sessionStore.saveSession({
				...session,
				phase: "planning",
				probeAssessment: assessment,
			});

			return {
				content: [{ type: "text" as const, text: PROBE_DONE_ACK_TEXT }],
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
				ctx.sessionStore.saveSession({
					...session,
					tree: bumpedTree,
				});
				const derived = derivePlanStatusesFromNodeIds(bumpedTree, session.nodeHistory);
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
						title: session.title,
						tree: bumpedTree,
						current: derived.current,
						visited: [...derived.visited],
						nodes: bumpedTree.nodes.map((n) => ({
							id: n.id,
							title: n.title,
							status: derivedNodeStatus(derived, n.id),
						})),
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
				"Stop your turn after calling this tool and wait for the learner's answer.",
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
				questionType: args.type,
			}),
	);

	registerUiTool(
		server,
		"submit_answer",
		{
			title: "Submit Answer to Pending Question",
			description:
				"Record and grade the learner's answer (with optional thinking-out-loud, readingThinking, and confidence 0-100) for the active pending question.",
			inputSchema: z.object({
				sessionId: z.string().min(1),
				questionId: z.string().optional().describe("Optional check against the currently pending questionId."),
				values: z.array(z.string()).optional().describe("Selected option value(s) for multiple choice."),
				choiceLetters: z
					.array(z.string())
					.optional()
					.describe("Optional convenience letters (A, B, ...) or 1-based numbers for CLI answers."),
				text: z.string().optional().describe("Free-text answer for recall/explain questions."),
				dontKnow: z.boolean().optional().describe("True if the learner chose 'I don't know'."),
				dismissed: z.boolean().optional().describe("True if the learner skipped/dismissed the question."),
				confidence: z.number().min(0).max(100).optional().describe("Confidence percentage (0-100) for quiz picks."),
				thinking: z.string().optional().describe("Learner's think-out-loud reasoning on the question."),
				readingThinking: z.string().optional().describe("Learner's thoughts while reading the preceding teaching prose."),
			}),
			_meta: {
				ui: {
					resourceUri: UI_URIS.questionCard,
					visibility: ["model", "app"],
				},
			},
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
						const idxFromLetter = clean.length === 1 && clean >= "A" && clean <= "Z"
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
						text: args.text,
						thinking: args.thinking,
						readingThinking: args.readingThinking,
						confidence: args.confidence,
					},
					pending.tool,
				);
			}

			ctx.sessionStore.saveSession({
				...session,
				pendingQuestion: undefined,
				answeredQuestions: [
					...session.answeredQuestions,
					{
						id: pending.id,
						tool: pending.tool,
						...(pending.nodeId ? { nodeId: pending.nodeId } : {}),
						answer: answerData,
					},
				],
			});

			const modelSummary = compactAnswerForModel(answerData);
			const revealedPayload = {
				sessionId: session.id,
				questionId: pending.id,
				status: "answered" as const,
				tool: pending.tool,
				...(pending.nodeId ? { nodeId: pending.nodeId } : {}),
				answer: modelSummary,
				...(answerData.correct !== undefined ? { correct: answerData.correct } : {}),
				...(answerData.correctIndices ? { correctIndices: answerData.correctIndices } : {}),
				...(answerData.explanation ? { explanation: answerData.explanation } : {}),
				...(answerData.committed ? { committedAnswer: answerData.committed } : {}),
			};

			const lines = [
				`Answer recorded for ${pending.tool} (${pending.id}): ${JSON.stringify(modelSummary)}`,
				...(answerData.explanation ? [`Committed explanation: ${answerData.explanation}`] : []),
				...(answerData.committed ? [`Committed answer: ${answerData.committed}`] : []),
			];

			return {
				content: [{ type: "text", text: lines.join("\n") }],
				structuredContent: revealedPayload,
			};
		},
	);
}
