/**
 * Deterministic prerequisite-aware selection engine (inspired by tutor-mcp + Math Academy).
 *
 * Ranks knowledge-graph propositions by urgency (active misconceptions, overdue FSRS
 * reviews, weak prerequisites blocking due descendants, unmastered frontier, and
 * unassessed propositions), recommends the cheapest undemonstrated practice mode,
 * and surfaces recent problem contexts to prevent surface memorization.
 *
 * Pure and browser-safe — zero IO.
 */

import type { GraphChain, GraphNode } from "../contracts/graph.ts";
import type {
	CognitiveSnapshot,
	NodeCognitiveState,
	PracticeMode,
	ReviewReason,
	ReviewRecommendation,
} from "../contracts/cognitive.ts";
import { BKT_MASTERY_THRESHOLD } from "./bkt.ts";
import { buildDependentMap, buildPrerequisiteMap } from "./fire.ts";

export interface SelectReviewQueueOptions {
	limit?: number;
	allowedNodeIds?: ReadonlySet<string>;
	includeUnassessed?: boolean;
	onlyDueOrWeak?: boolean;
}

function round2(v: number): number {
	return Math.round(v * 100) / 100;
}

function chooseRecommendedMode(
	state: NodeCognitiveState,
	hasPremises: boolean,
): PracticeMode {
	if (state.bkt.observations === 0 || state.bkt.mastery < 0.55) {
		return "recall";
	}
	if (state.activeMisconceptions.length > 0) {
		return "discrimination";
	}
	if (state.bkt.mastery < 0.8) {
		return "discrimination";
	}
	return hasPremises ? "composition" : "discrimination";
}

export function selectReviewQueue(
	snapshot: CognitiveSnapshot,
	propositions: ReadonlyArray<Pick<GraphNode, "id" | "name" | "statement">>,
	chains: ReadonlyArray<Pick<GraphChain, "premises" | "conclusion">>,
	options: SelectReviewQueueOptions = {},
): ReviewRecommendation[] {
	const limit = options.limit ?? 10;
	const includeUnassessed = options.includeUnassessed ?? true;
	const onlyDueOrWeak = options.onlyDueOrWeak ?? false;

	const prereqMap = buildPrerequisiteMap(chains);
	const depMap = buildDependentMap(chains);
	const propById = new Map(propositions.map((p) => [p.id, p]));

	// Identify nodes that are weak prerequisites blocking a due or weak descendant.
	const blocksDueDescendants = new Map<string, string[]>();
	for (const prop of propositions) {
		const st = snapshot.nodes[prop.id];
		if (!st) continue;
		const descendantNeedsWork =
			st.isDue || st.activeMisconceptions.length > 0 || st.bkt.mastery < BKT_MASTERY_THRESHOLD;
		if (!descendantNeedsWork) continue;

		for (const weakPrem of st.weakPrerequisites) {
			if (options.allowedNodeIds && !options.allowedNodeIds.has(weakPrem)) continue;
			const list = blocksDueDescendants.get(weakPrem);
			if (list) list.push(prop.id);
			else blocksDueDescendants.set(weakPrem, [prop.id]);
		}
	}

	const candidates: ReviewRecommendation[] = [];

	for (const prop of propositions) {
		if (options.allowedNodeIds && !options.allowedNodeIds.has(prop.id)) continue;
		const st = snapshot.nodes[prop.id];
		if (!st) continue;

		const reasons: ReviewReason[] = [];
		let priority = 0;

		const unblocks = blocksDueDescendants.get(prop.id) ?? [];
		const hasActiveMc = st.activeMisconceptions.length > 0;
		const hasHighMc = st.activeMisconceptions.some((m) => m.severity === "high" || m.status === "regressed");
		const isUnassessed = st.bkt.observations === 0 && st.fsrs.implicitReviews === 0;

		if (hasActiveMc) {
			reasons.push("active_misconception");
			priority += hasHighMc ? 130 : 105;
			priority += Math.min(20, st.activeMisconceptions.length * 8);
		}

		if (st.isDue) {
			reasons.push("overdue");
			const retentionDeficit = st.retrievability !== null ? Math.max(0, 0.9 - st.retrievability) : 0.2;
			priority += 70 + Math.min(35, st.overdueDays * 5) + retentionDeficit * 45;
		}

		if (unblocks.length > 0) {
			reasons.push("prerequisite_for_due");
			priority += 45 + Math.min(25, unblocks.length * 10);
		}

		if (!isUnassessed && st.bkt.mastery < BKT_MASTERY_THRESHOLD) {
			reasons.push("below_mastery");
			priority += (BKT_MASTERY_THRESHOLD - st.bkt.mastery) * 65;
		}

		if (isUnassessed) {
			if (!includeUnassessed) continue;
			reasons.push("unassessed");
			// Unlocked foundational unassessed nodes come ahead of unassessed leaf nodes.
			const depCount = (depMap.get(prop.id) ?? []).length;
			priority += 32 + Math.min(18, depCount * 6);
		}

		if (onlyDueOrWeak && reasons.length === 0) continue;
		if (reasons.length === 0) {
			// Mastered and not due yet — keep tiny baseline score only if caller asked for all nodes.
			priority = Math.max(0.1, (1 - (st.retrievability ?? 1)) * 20);
		}

		// Prerequisite gating: if this node has weak prerequisites, penalize its priority so
		// its prerequisites naturally float above it in the queue.
		if (!st.prerequisiteReady) {
			priority *= 0.45;
		}

		const hasPremises = (prereqMap.get(prop.id)?.length ?? 0) > 0;
		const recommendedMode = chooseRecommendedMode(st, hasPremises);

		candidates.push({
			nodeId: prop.id,
			name: prop.name,
			statement: prop.statement,
			priority: round2(priority),
			status: st.status,
			recommendedMode,
			reasons,
			mastery: st.bkt.mastery,
			retrievability: st.retrievability,
			effectiveMastery: st.effectiveMastery,
			overdueDays: st.overdueDays,
			dueAt: st.fsrs.dueAt,
			prerequisiteReady: st.prerequisiteReady,
			blockedBy: st.weakPrerequisites.filter((id) => propById.has(id)),
			unblocks,
			activeMisconceptions: st.activeMisconceptions.map((m) => ({
				id: m.id,
				wrongBelief: m.wrongBelief,
				correction: m.correction,
				severity: m.severity,
			})),
			recentSurfaces: st.recentSurfaces,
		});
	}

	candidates.sort(
		(a, b) =>
			b.priority - a.priority ||
			a.effectiveMastery - b.effectiveMastery ||
			a.nodeId.localeCompare(b.nodeId),
	);

	return candidates.slice(0, Math.max(1, limit));
}
