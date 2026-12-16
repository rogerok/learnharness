/**
 * FIRe (Fractional Implicit Repetition) — prerequisite graph traversal for
 * upstream implicit credit on successful downstream mastery and direct-prerequisite
 * diagnostics on downstream failure.
 *
 * Pure graph algorithms — cycle-safe, deterministic, browser-safe.
 */

import type { GraphChain } from "../contracts/graph.ts";
import type { FsrsRating } from "../contracts/cognitive.ts";

export interface UpstreamAncestorCredit {
	nodeId: string;
	depth: number;
	credit: number;
}

/**
 * Build adjacency map: conclusionId -> sorted unique direct premise IDs.
 * In LearnHarness chains, `premises => conclusion` means every premise is a
 * logical prerequisite of the conclusion.
 */
export function buildPrerequisiteMap(
	chains: ReadonlyArray<Pick<GraphChain, "premises" | "conclusion">>,
): Map<string, string[]> {
	const raw = new Map<string, Set<string>>();
	for (const chain of chains) {
		let set = raw.get(chain.conclusion);
		if (!set) {
			set = new Set<string>();
			raw.set(chain.conclusion, set);
		}
		for (const p of chain.premises) {
			if (p !== chain.conclusion) set.add(p);
		}
	}
	const out = new Map<string, string[]>();
	for (const [conclusion, set] of raw) {
		out.set(conclusion, [...set].sort());
	}
	return out;
}

/**
 * Build reverse adjacency map: premiseId -> sorted unique direct dependent conclusion IDs.
 */
export function buildDependentMap(
	chains: ReadonlyArray<Pick<GraphChain, "premises" | "conclusion">>,
): Map<string, string[]> {
	const raw = new Map<string, Set<string>>();
	for (const chain of chains) {
		for (const p of chain.premises) {
			if (p === chain.conclusion) continue;
			let set = raw.get(p);
			if (!set) {
				set = new Set<string>();
				raw.set(p, set);
			}
			set.add(chain.conclusion);
		}
	}
	const out = new Map<string, string[]>();
	for (const [premise, set] of raw) {
		out.set(premise, [...set].sort());
	}
	return out;
}

export function getDirectPrerequisites(
	nodeId: string,
	prereqMap: ReadonlyMap<string, string[]>,
): string[] {
	return prereqMap.get(nodeId) ?? [];
}

/**
 * Collect upstream prerequisite ancestors of `nodeId` with geometrically decaying
 * FIRe implicit credit weights.
 *
 * - Only triggered for successful retrieval (`rating === 3` or `rating === 4`).
 * - Max traversal depth defaults to 3 hops.
 * - Cycle-safe; when an ancestor is reachable via multiple paths, retains the
 *   shallowest depth / highest credit.
 */
export function collectUpstreamAncestors(
	nodeId: string,
	prereqMap: ReadonlyMap<string, string[]>,
	rating: FsrsRating,
	maxDepth = 3,
): UpstreamAncestorCredit[] {
	if (rating < 3 || maxDepth <= 0) return [];

	const baseCredit = rating === 4 ? 0.55 : 0.42;
	const decayPerHop = 0.5;
	const minCredit = 0.08;

	const bestByNode = new Map<string, UpstreamAncestorCredit>();
	const queue: Array<{ id: string; depth: number }> = [{ id: nodeId, depth: 0 }];
	const visitedDepth = new Map<string, number>([[nodeId, 0]]);

	while (queue.length > 0) {
		const cur = queue.shift()!;
		if (cur.depth >= maxDepth) continue;

		const premises = prereqMap.get(cur.id) ?? [];
		const nextDepth = cur.depth + 1;
		// Slightly dilute credit if a conclusion fans out across many co-premises,
		// while preserving meaningful credit on normal 1-3 premise chains.
		const fanoutScale = premises.length > 3 ? Math.max(0.6, 3 / premises.length) : 1;
		const credit = Math.round(baseCredit * Math.pow(decayPerHop, nextDepth - 1) * fanoutScale * 10000) / 10000;
		if (credit < minCredit) continue;

		for (const premiseId of premises) {
			if (premiseId === nodeId) continue;
			const prev = bestByNode.get(premiseId);
			if (!prev || credit > prev.credit) {
				bestByNode.set(premiseId, { nodeId: premiseId, depth: nextDepth, credit });
			}
			const seenDepth = visitedDepth.get(premiseId);
			if (seenDepth === undefined || nextDepth < seenDepth) {
				visitedDepth.set(premiseId, nextDepth);
				queue.push({ id: premiseId, depth: nextDepth });
			}
		}
	}

	return [...bestByNode.values()].sort(
		(a, b) => a.depth - b.depth || b.credit - a.credit || a.nodeId.localeCompare(b.nodeId),
	);
}
