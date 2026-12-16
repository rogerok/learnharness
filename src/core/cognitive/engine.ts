/**
 * Cognitive engine — deterministic replay of evidence and misconception ledgers
 * over the live knowledge graph (propositions + reasoning chains).
 *
 * Combines:
 *   - BKT (Bayesian Knowledge Tracing with confidence calibration)
 *   - FSRS-5 (Free Spaced Repetition Scheduler)
 *   - FIRe (Fractional Implicit Repetition across prerequisite chains)
 *   - Misconceptions registry
 *   - Confidence calibration analytics (Brier score, ECE, bias)
 *
 * Pure and browser-safe — zero store or MCP imports.
 */

import type { GraphChain, GraphNode } from "../contracts/graph.ts";
import type {
	BktState,
	CognitiveSnapshot,
	EvidenceEvent,
	FireCreditEntry,
	FsrsState,
	MisconceptionEvent,
	MisconceptionRecord,
	NodeCognitiveState,
	NodeCognitiveStatus,
	NodeUpdateDelta,
} from "../contracts/cognitive.ts";
import {
	applyImplicitBktCredit,
	applyStructuralKnockbackBkt,
	BKT_MASTERY_THRESHOLD,
	BKT_PREREQ_THRESHOLD,
	initialBktState,
	updateBkt,
} from "./bkt.ts";
import { classifyConfidenceSignal, computeCalibrationReport } from "./calibration.ts";
import { buildPrerequisiteMap, collectUpstreamAncestors, getDirectPrerequisites } from "./fire.ts";
import {
	applyImplicitFsrsCredit,
	applyKnockbackFsrs,
	DEFAULT_TARGET_RETENTION,
	elapsedDaysBetween,
	initialFsrsState,
	nextIntervalDays,
	retrievability,
	reviewFsrs,
} from "./fsrs.ts";
import { mergeMisconceptionEvents } from "./misconceptions.ts";

const MAX_RECENT_SURFACES = 6;
const MS_PER_DAY = 86_400_000;

function round4(v: number): number {
	return Math.round(v * 10000) / 10000;
}

export function compactSurfaceSummary(text: string | undefined, maxChars = 120): string | undefined {
	if (!text) return undefined;
	const oneLine = text.replace(/\s+/g, " ").trim();
	if (!oneLine) return undefined;
	return oneLine.length <= maxChars ? oneLine : `${oneLine.slice(0, maxChars - 1)}…`;
}

function initialPriorForNode(node: Pick<GraphNode, "provenance">): number {
	const hasTeaching = node.provenance.some((p) => p.chatId.startsWith("ses_"));
	if (hasTeaching) return 0.25;
	const hasNotes = node.provenance.some((p) => p.chatId.startsWith("src_"));
	if (hasNotes) return 0.15;
	return 0.2;
}

export interface DeriveCognitiveInput {
	propositions: ReadonlyArray<Pick<GraphNode, "id" | "name" | "statement" | "provenance">>;
	chains: ReadonlyArray<Pick<GraphChain, "premises" | "conclusion">>;
	evidence: ReadonlyArray<EvidenceEvent>;
	misconceptionEvents: ReadonlyArray<MisconceptionEvent>;
	now?: string;
	targetRetention?: number;
}

interface WorkingNode {
	bkt: BktState;
	fsrs: FsrsState;
	events: EvidenceEvent[];
	surfaces: string[];
}

function deriveStatus(params: {
	bkt: BktState;
	fsrs: FsrsState;
	isDue: boolean;
	activeMisconceptionsCount: number;
}): NodeCognitiveStatus {
	if (params.activeMisconceptionsCount > 0) return "misconception";
	if (params.bkt.observations === 0 && params.fsrs.implicitReviews === 0) return "unassessed";
	if (params.isDue) return "due";
	if (params.bkt.mastery < BKT_MASTERY_THRESHOLD || params.fsrs.lastRating === 1) return "fragile";
	return "mastered";
}

function replayWorkingStates(
	propositions: ReadonlyArray<Pick<GraphNode, "id" | "provenance">>,
	chains: ReadonlyArray<Pick<GraphChain, "premises" | "conclusion">>,
	evidence: ReadonlyArray<EvidenceEvent>,
	targetRetention: number,
): {
	working: Map<string, WorkingNode>;
	prereqMap: Map<string, string[]>;
	lastFireByEventId: Map<string, FireCreditEntry[]>;
} {
	const working = new Map<string, WorkingNode>();
	for (const node of propositions) {
		working.set(node.id, {
			bkt: initialBktState(initialPriorForNode(node)),
			fsrs: initialFsrsState(),
			events: [],
			surfaces: [],
		});
	}

	const prereqMap = buildPrerequisiteMap(chains);
	const sortedEvents = [...evidence].sort(
		(a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id),
	);
	const lastFireByEventId = new Map<string, FireCreditEntry[]>();

	for (const ev of sortedEvents) {
		const cur = working.get(ev.nodeId);
		if (!cur) continue; // Node was deleted from graph; skip cleanly.

		cur.events.push(ev);
		if (ev.surfaceSummary) {
			const clean = compactSurfaceSummary(ev.surfaceSummary);
			if (clean) {
				cur.surfaces = [clean, ...cur.surfaces.filter((s) => s !== clean)].slice(0, MAX_RECENT_SURFACES);
			}
		}

		cur.bkt = updateBkt(cur.bkt, {
			outcome: ev.outcome,
			source: ev.source,
			at: ev.at,
			confidence: ev.confidence,
			rung: ev.rung,
			missClass: ev.missClass,
		});

		const reviewed = reviewFsrs(cur.fsrs, ev.rating, ev.at, targetRetention);
		cur.fsrs = reviewed.state;

		// FIRe upstream credit on successful retrieval (rating Good=3 or Easy=4).
		if (ev.rating >= 3) {
			const ancestors = collectUpstreamAncestors(ev.nodeId, prereqMap, ev.rating);
			const creditsApplied: FireCreditEntry[] = [];
			for (const anc of ancestors) {
				const ancState = working.get(anc.nodeId);
				if (!ancState) continue;
				const stabilityBefore = ancState.fsrs.stability;
				ancState.bkt = applyImplicitBktCredit(ancState.bkt, anc.credit, ev.at);
				ancState.fsrs = applyImplicitFsrsCredit(
					ancState.fsrs,
					anc.credit,
					ev.at,
					ev.nodeId,
					targetRetention,
				);
				creditsApplied.push({
					nodeId: anc.nodeId,
					depth: anc.depth,
					credit: anc.credit,
					stabilityBefore,
					stabilityAfter: ancState.fsrs.stability,
					dueAfter: ancState.fsrs.dueAt,
				});
			}
			if (creditsApplied.length > 0) {
				lastFireByEventId.set(ev.id, creditsApplied);
			}
		} else if (ev.rating === 1 && ev.missClass === "structural") {
			// Reverse FIRe caution knockback on direct prerequisites for structural misses.
			for (const premId of getDirectPrerequisites(ev.nodeId, prereqMap)) {
				const premState = working.get(premId);
				if (!premState) continue;
				premState.bkt = applyStructuralKnockbackBkt(premState.bkt, 0.12, ev.at);
				premState.fsrs = applyKnockbackFsrs(premState.fsrs, 0.18, ev.at, targetRetention);
			}
		}
	}

	return { working, prereqMap, lastFireByEventId };
}

/**
 * Derive full cognitive snapshot for all live propositions in the knowledge graph.
 */
export function deriveCognitiveSnapshot(input: DeriveCognitiveInput): CognitiveSnapshot {
	const nowIso = input.now ?? new Date().toISOString();
	const nowMs = Date.parse(nowIso);
	const targetRetention = input.targetRetention ?? DEFAULT_TARGET_RETENTION;

	const liveIds = new Set(input.propositions.map((p) => p.id));
	const { working, prereqMap } = replayWorkingStates(
		input.propositions,
		input.chains,
		input.evidence,
		targetRetention,
	);
	const misconceptions = mergeMisconceptionEvents(input.misconceptionEvents, liveIds);

	const activeMcByNode = new Map<string, MisconceptionRecord[]>();
	const repairedMcByNode = new Map<string, MisconceptionRecord[]>();
	for (const mc of misconceptions) {
		for (const nid of mc.nodeIds) {
			const map = mc.status === "repaired" ? repairedMcByNode : activeMcByNode;
			const list = map.get(nid);
			if (list) list.push(mc);
			else map.set(nid, [mc]);
		}
	}

	// First pass: compute per-node retrievability, due status, and BKT/FSRS values.
	const interim = new Map<
		string,
		{
			bkt: BktState;
			fsrs: FsrsState;
			retrievability: number | null;
			effectiveMastery: number;
			isDue: boolean;
			overdueDays: number;
			activeMisconceptions: MisconceptionRecord[];
			repairedMisconceptions: MisconceptionRecord[];
			recentSurfaces: string[];
			events: EvidenceEvent[];
		}
	>();

	for (const prop of input.propositions) {
		const w = working.get(prop.id)!;
		let r: number | null = null;
		let isDue = false;
		let overdueDays = 0;

		if (w.fsrs.stability > 0 && w.fsrs.lastReviewAt) {
			const elapsed = elapsedDaysBetween(w.fsrs.lastReviewAt, nowIso);
			r = retrievability(elapsed, w.fsrs.stability);
			if (w.fsrs.dueAt) {
				const dueMs = Date.parse(w.fsrs.dueAt);
				if (Number.isFinite(dueMs) && Number.isFinite(nowMs)) {
					const diffDays = (nowMs - dueMs) / MS_PER_DAY;
					if (diffDays >= 0) {
						isDue = true;
						overdueDays = round4(diffDays);
					}
				}
			}
			if (r < targetRetention) {
				isDue = true;
			}
		}

		const effectiveMastery = round4(w.bkt.mastery * (r ?? 1));
		interim.set(prop.id, {
			bkt: w.bkt,
			fsrs: w.fsrs,
			retrievability: r,
			effectiveMastery,
			isDue,
			overdueDays,
			activeMisconceptions: activeMcByNode.get(prop.id) ?? [],
			repairedMisconceptions: repairedMcByNode.get(prop.id) ?? [],
			recentSurfaces: w.surfaces,
			events: w.events,
		});
	}

	// Second pass: evaluate prerequisite readiness against direct premises.
	const nodes: Record<string, NodeCognitiveState> = {};
	let masteredCount = 0;
	let dueCount = 0;
	let fragileCount = 0;
	let unassessedCount = 0;
	const dueNodeIds: string[] = [];

	for (const prop of input.propositions) {
		const item = interim.get(prop.id)!;
		const directPrereqs = getDirectPrerequisites(prop.id, prereqMap).filter((pid) => interim.has(pid));
		const weakPrerequisites: string[] = [];
		for (const pid of directPrereqs) {
			const pState = interim.get(pid)!;
			const pWeak =
				pState.activeMisconceptions.length > 0 ||
				pState.bkt.mastery < BKT_PREREQ_THRESHOLD ||
				(pState.retrievability !== null && pState.retrievability < 0.65);
			if (pWeak) weakPrerequisites.push(pid);
		}

		const status = deriveStatus({
			bkt: item.bkt,
			fsrs: item.fsrs,
			isDue: item.isDue,
			activeMisconceptionsCount: item.activeMisconceptions.length,
		});

		if (status === "mastered") masteredCount += 1;
		else if (status === "due") dueCount += 1;
		else if (status === "unassessed") unassessedCount += 1;
		else fragileCount += 1; // fragile or misconception

		if (item.isDue || item.activeMisconceptions.length > 0) {
			dueNodeIds.push(prop.id);
		}

		nodes[prop.id] = {
			nodeId: prop.id,
			status,
			bkt: item.bkt,
			fsrs: item.fsrs,
			retrievability: item.retrievability,
			effectiveMastery: item.effectiveMastery,
			isDue: item.isDue,
			overdueDays: item.overdueDays,
			prerequisiteReady: weakPrerequisites.length === 0,
			weakPrerequisites,
			activeMisconceptions: item.activeMisconceptions,
			repairedMisconceptions: item.repairedMisconceptions,
			recentSurfaces: item.recentSurfaces,
			calibration: computeCalibrationReport(item.events),
		};
	}

	const liveEvidence = input.evidence.filter((e) => liveIds.has(e.nodeId));
	const activeMisconceptionsCount = misconceptions.filter((m) => m.status !== "repaired").length;

	return {
		evaluatedAt: nowIso,
		nodes,
		misconceptions,
		summary: {
			totalNodes: input.propositions.length,
			masteredCount,
			dueCount,
			fragileCount,
			unassessedCount,
			activeMisconceptionsCount,
			dueNodeIds,
			calibration: computeCalibrationReport(liveEvidence),
		},
	};
}

/**
 * Compute transparent before/after cognitive deltas for a newly appended batch of
 * evidence events (used by `conclude`, `submit_answer`, and `cognitive_record_evidence`).
 */
export function computeEvidenceBatchDeltas(input: {
	propositions: ReadonlyArray<Pick<GraphNode, "id" | "name" | "statement" | "provenance">>;
	chains: ReadonlyArray<Pick<GraphChain, "premises" | "conclusion">>;
	priorEvidence: ReadonlyArray<EvidenceEvent>;
	newEvents: ReadonlyArray<EvidenceEvent>;
	misconceptionEvents: ReadonlyArray<MisconceptionEvent>;
	now?: string;
	targetRetention?: number;
}): NodeUpdateDelta[] {
	const nowIso = input.now ?? input.newEvents[input.newEvents.length - 1]?.at ?? new Date().toISOString();
	const targetRetention = input.targetRetention ?? DEFAULT_TARGET_RETENTION;
	const nameOf = new Map(input.propositions.map((p) => [p.id, p.name]));

	const beforeSnap = deriveCognitiveSnapshot({
		propositions: input.propositions,
		chains: input.chains,
		evidence: input.priorEvidence,
		misconceptionEvents: input.misconceptionEvents,
		now: nowIso,
		targetRetention,
	});

	const allEvidence = [...input.priorEvidence, ...input.newEvents];
	const { lastFireByEventId, prereqMap } = replayWorkingStates(
		input.propositions,
		input.chains,
		allEvidence,
		targetRetention,
	);
	const afterSnap = deriveCognitiveSnapshot({
		propositions: input.propositions,
		chains: input.chains,
		evidence: allEvidence,
		misconceptionEvents: input.misconceptionEvents,
		now: nowIso,
		targetRetention,
	});

	const deltas: NodeUpdateDelta[] = [];
	for (const ev of input.newEvents) {
		const before = beforeSnap.nodes[ev.nodeId];
		const after = afterSnap.nodes[ev.nodeId];
		if (!after) continue;

		const fireCredits = lastFireByEventId.get(ev.id) ?? [];
		const suspectedWeakPrerequisites: NodeUpdateDelta["suspectedWeakPrerequisites"] = [];
		if (ev.rating === 1) {
			for (const premId of getDirectPrerequisites(ev.nodeId, prereqMap)) {
				const pAfter = afterSnap.nodes[premId];
				if (!pAfter) continue;
				if (
					pAfter.bkt.mastery < 0.72 ||
					(pAfter.retrievability !== null && pAfter.retrievability < 0.75) ||
					pAfter.activeMisconceptions.length > 0
				) {
					suspectedWeakPrerequisites.push({
						nodeId: premId,
						name: nameOf.get(premId) ?? premId,
						mastery: pAfter.bkt.mastery,
						retrievability: pAfter.retrievability,
					});
				}
			}
		}

		const calibrationSignal = classifyConfidenceSignal({
			correct: ev.outcome === "correct",
			dontKnow: ev.outcome === "dont_know",
			confidence: ev.confidence,
		});

		const intervalDays =
			ev.rating === 1
				? Math.min(nextIntervalDays(after.fsrs.stability, targetRetention), 0.5)
				: nextIntervalDays(after.fsrs.stability, targetRetention);

		deltas.push({
			nodeId: ev.nodeId,
			name: nameOf.get(ev.nodeId) ?? ev.nodeId,
			rating: ev.rating,
			masteryBefore: before?.bkt.mastery ?? initialBktState().mastery,
			masteryAfter: after.bkt.mastery,
			retrievabilityAfter: after.retrievability,
			stabilityAfter: after.fsrs.stability,
			dueAfter: after.fsrs.dueAt,
			intervalDays: round4(intervalDays),
			calibrationSignal,
			fireCredits,
			suspectedWeakPrerequisites,
		});
	}

	return deltas;
}
