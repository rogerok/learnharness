/**
 * Misconceptions registry reducer — deterministic event-sourced replay of
 * append-only MisconceptionEvent lines into current MisconceptionRecord state.
 *
 * Pure, browser-safe, zero IO.
 */

import type {
	MisconceptionEvent,
	MisconceptionRecord,
	MisconceptionSeverity,
} from "../contracts/cognitive.ts";

const SEVERITY_RANK: Record<MisconceptionSeverity, number> = {
	low: 1,
	medium: 2,
	high: 3,
};

function higherSeverity(a: MisconceptionSeverity, b?: MisconceptionSeverity): MisconceptionSeverity {
	if (!b) return a;
	return SEVERITY_RANK[b] > SEVERITY_RANK[a] ? b : a;
}

/**
 * Replay append-only misconception ledger events into deduplicated records,
 * sorted with active/regressed high-severity items first.
 */
export function mergeMisconceptionEvents(
	events: ReadonlyArray<MisconceptionEvent>,
	liveNodeIds?: ReadonlySet<string>,
): MisconceptionRecord[] {
	const byId = new Map<string, MisconceptionRecord>();

	for (const ev of events) {
		const existing = byId.get(ev.id);

		if (ev.action === "record") {
			if (!existing) {
				const wrongBelief = ev.wrongBelief?.trim();
				const correction = ev.correction?.trim();
				if (!wrongBelief || !correction) continue;
				const defaultSeverity: MisconceptionSeverity =
					ev.severity ?? (ev.sourceConfidence !== undefined && ev.sourceConfidence >= 70 ? "high" : "medium");
				byId.set(ev.id, {
					id: ev.id,
					nodeIds: [...new Set(ev.nodeIds ?? [])],
					...(ev.topic?.trim() ? { topic: ev.topic.trim() } : {}),
					wrongBelief,
					correction,
					severity: defaultSeverity,
					status: "active",
					occurrences: 1,
					...(ev.sourceConfidence !== undefined ? { sourceConfidence: ev.sourceConfidence } : {}),
					...(ev.sessionId ? { sessionId: ev.sessionId } : {}),
					evidenceIds: ev.evidenceId ? [ev.evidenceId] : [],
					createdAt: ev.at,
					updatedAt: ev.at,
				});
			} else {
				const mergedNodes = [...new Set([...existing.nodeIds, ...(ev.nodeIds ?? [])])];
				const mergedEvidence =
					ev.evidenceId && !existing.evidenceIds.includes(ev.evidenceId)
						? [...existing.evidenceIds, ev.evidenceId]
						: existing.evidenceIds;
				byId.set(ev.id, {
					...existing,
					nodeIds: mergedNodes,
					...(ev.topic?.trim() ? { topic: ev.topic.trim() } : {}),
					wrongBelief: ev.wrongBelief?.trim() || existing.wrongBelief,
					correction: ev.correction?.trim() || existing.correction,
					severity: higherSeverity(existing.severity, ev.severity),
					status: existing.status === "repaired" ? "regressed" : "active",
					occurrences: existing.occurrences + 1,
					...(ev.sourceConfidence !== undefined ? { sourceConfidence: ev.sourceConfidence } : {}),
					evidenceIds: mergedEvidence,
					updatedAt: ev.at,
				});
			}
			continue;
		}

		if (!existing) continue;

		if (ev.action === "resolve") {
			byId.set(ev.id, {
				...existing,
				...(ev.correction?.trim() ? { correction: ev.correction.trim() } : {}),
				status: "repaired",
				updatedAt: ev.at,
				repairedAt: ev.at,
				evidenceIds:
					ev.evidenceId && !existing.evidenceIds.includes(ev.evidenceId)
						? [...existing.evidenceIds, ev.evidenceId]
						: existing.evidenceIds,
			});
		} else if (ev.action === "regress") {
			byId.set(ev.id, {
				...existing,
				severity: higherSeverity(existing.severity, ev.severity ?? "high"),
				status: "regressed",
				occurrences: existing.occurrences + 1,
				...(ev.sourceConfidence !== undefined ? { sourceConfidence: ev.sourceConfidence } : {}),
				updatedAt: ev.at,
				evidenceIds:
					ev.evidenceId && !existing.evidenceIds.includes(ev.evidenceId)
						? [...existing.evidenceIds, ev.evidenceId]
						: existing.evidenceIds,
			});
		}
	}

	const records = [...byId.values()].map((rec) =>
		liveNodeIds
			? { ...rec, nodeIds: rec.nodeIds.filter((id) => liveNodeIds.has(id)) }
			: rec,
	);

	const statusRank: Record<MisconceptionRecord["status"], number> = {
		regressed: 0,
		active: 1,
		repaired: 2,
	};

	return records.sort(
		(a, b) =>
			statusRank[a.status] - statusRank[b.status] ||
			SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
			b.updatedAt.localeCompare(a.updatedAt) ||
			a.id.localeCompare(b.id),
	);
}
