import { createHash } from "node:crypto";
import type { PlanTree } from "./contracts.ts";
import { getGraph } from "./graph.ts";
import type { GraphStore } from "./ports.ts";
import type { QuestionAnswerData, QuestionData } from "./question-core.ts";

export interface CoverageSessionInput {
	id: string;
	kind: "teaching" | "practice";
	tree?: PlanTree;
	answeredQuestions: Array<{
		id: string;
		tool: string;
		phase?: "probe" | "teach";
		nodeId?: string;
		questionData?: QuestionData;
		answer: QuestionAnswerData;
	}>;
}

export interface CoverageSlot {
	stepId: string;
	nodeId?: string;
	nodeTitle?: string;
	fp: string;
	tokens: number;
	summaryText: string;
}

export interface SessionCoverageSummary {
	coveredSteps: number;
	uncoveredSteps: number;
	uncoveredTokens: number;
	uncoveredFingerprints: string[];
	uncoveredSlots: CoverageSlot[];
	shouldExtractMilestone: boolean;
}

export const MILESTONE_UNCOVERED_STEPS = 4;
export const MILESTONE_UNCOVERED_TOKENS = 1500;

/**
 * Derive deterministic coverage slots from completed teaching steps in a
 * teaching session. Each answered `quiz` / `explain` (or phase === "teach")
 * question produces one slot fingerprinted by sessionId + stepId + question +
 * committed explanation/reference answer.
 */
export function buildSessionCoverageSlots(session: CoverageSessionInput): CoverageSlot[] {
	if (session.kind !== "teaching") return [];
	const nodeTitles = new Map((session.tree?.nodes ?? []).map((n) => [n.id, n.title]));
	const slots: CoverageSlot[] = [];

	for (const record of session.answeredQuestions) {
		if (record.tool === "ask_user_question") continue;
		const isTeachStep = record.phase === "teach" || record.tool === "quiz" || record.tool === "explain";
		if (!isTeachStep) continue;

		const question = record.questionData?.question ?? record.answer.questionText ?? "";
		const explanationOrCommitted =
			record.answer.explanation ??
			record.answer.committed ??
			record.questionData?.explanation ??
			record.questionData?.committedAnswer ??
			"";
		const nodeTitle = record.nodeId ? nodeTitles.get(record.nodeId) : undefined;

		const lines: string[] = [];
		const headerParts = [
			`[${record.tool.toUpperCase()} ${record.id}]`,
			...(record.nodeId ? [`node: ${record.nodeId}${nodeTitle ? ` (${nodeTitle})` : ""}`] : []),
		];
		lines.push(headerParts.join(" "));
		if (question) lines.push(`Question: ${question}`);
		if (explanationOrCommitted) lines.push(`Teaching commitment: ${explanationOrCommitted}`);
		const summaryText = lines.join("\n");

		const fp = createHash("sha256")
			.update(`${session.id}\0${record.id}\0${question}\0${explanationOrCommitted}`)
			.digest("hex");
		const tokens = Math.max(1, Math.ceil(summaryText.length / 4));

		slots.push({
			stepId: record.id,
			...(record.nodeId ? { nodeId: record.nodeId } : {}),
			...(nodeTitle ? { nodeTitle } : {}),
			fp,
			tokens,
			summaryText,
		});
	}

	return slots;
}

/**
 * Compare a teaching session's coverage slots against `coverage.jsonl` in
 * `graphStore` and report covered/uncovered counts plus milestone trigger.
 */
export function computeSessionCoverage(
	session: CoverageSessionInput,
	graphStore: GraphStore,
): SessionCoverageSummary {
	const slots = buildSessionCoverageSlots(session);
	const coveredFps = new Set(
		graphStore
			.readCoverage()
			.filter((entry) => entry.chatId === session.id)
			.map((entry) => entry.fp),
	);

	let coveredSteps = 0;
	const uncoveredSlots: CoverageSlot[] = [];
	for (const slot of slots) {
		if (coveredFps.has(slot.fp)) {
			coveredSteps += 1;
		} else {
			uncoveredSlots.push(slot);
		}
	}

	const uncoveredTokens = uncoveredSlots.reduce((sum, s) => sum + s.tokens, 0);
	const shouldExtractMilestone =
		uncoveredSlots.length >= MILESTONE_UNCOVERED_STEPS || uncoveredTokens >= MILESTONE_UNCOVERED_TOKENS;

	return {
		coveredSteps,
		uncoveredSteps: uncoveredSlots.length,
		uncoveredTokens,
		uncoveredFingerprints: uncoveredSlots.map((s) => s.fp),
		uncoveredSlots,
		shouldExtractMilestone,
	};
}

/**
 * Append `coverage.jsonl` entries for all currently uncovered teaching steps
 * of `session`, plus a `sessions.jsonl` checkpoint. Returns the number of
 * newly covered steps recorded.
 */
export function recordSessionCoverage(
	session: CoverageSessionInput,
	graphStore: GraphStore,
	foldedAt: string = new Date().toISOString(),
): number {
	const summary = computeSessionCoverage(session, graphStore);
	if (summary.uncoveredSlots.length === 0) return 0;
	for (const slot of summary.uncoveredSlots) {
		graphStore.appendCoverage({
			chatId: session.id,
			fp: slot.fp,
			tokens: slot.tokens,
			foldedAt,
		});
	}
	graphStore.appendCheckpoint({
		chatId: session.id,
		foldedAt,
	});
	return summary.uncoveredSlots.length;
}

/**
 * Build the `THE GRAPH SO FAR` digest for a source (teaching session or
 * imported notes file) so `graph-extractor` can reference existing node IDs
 * verbatim and avoid re-deriving already recorded chains.
 */
export function buildSourceGraphDigest(graphStore: GraphStore, sourceId: string): string {
	const graph = getGraph(graphStore);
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
