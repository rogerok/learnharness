import assert from "node:assert/strict";
import test from "node:test";
import {
	buildPrerequisiteMap,
	classifyConfidenceSignal,
	collectUpstreamAncestors,
	computeCalibrationReport,
	deriveCognitiveSnapshot,
	deriveRatingFromPractice,
	deriveRatingFromQuiz,
	initialBktState,
	initialFsrsState,
	mergeMisconceptionEvents,
	nextIntervalDays,
	retrievability,
	reviewFsrs,
	selectReviewQueue,
	updateBkt,
} from "../src/core/cognitive/index.ts";
import type { EvidenceEvent, MisconceptionEvent } from "../src/core/contracts/cognitive.ts";

test("BKT modulates mastery updates with confidence calibration, hints, and missClass", () => {
	const base = initialBktState(0.3);
	const t1 = "2026-12-01T10:00:00.000Z";

	// Confident correct answer lifts mastery strongly
	const confidentHit = updateBkt(base, {
		outcome: "correct",
		source: "quiz",
		confidence: 95,
		at: t1,
	});
	// Lucky guess (30% confidence) damps upward credit significantly
	const luckyHit = updateBkt(base, {
		outcome: "correct",
		source: "quiz",
		confidence: 30,
		at: t1,
	});
	assert.ok(confidentHit.mastery > luckyHit.mastery + 0.15, `expected ${confidentHit.mastery} > ${luckyHit.mastery} + 0.15`);

	// High-confidence miss (hypercorrection) drops mastery harder than careless slip
	const mastered = initialBktState(0.8);
	const hyperMiss = updateBkt(mastered, {
		outcome: "incorrect",
		source: "quiz",
		confidence: 95,
		at: t1,
	});
	const carelessMiss = updateBkt(mastered, {
		outcome: "incorrect",
		source: "practice",
		missClass: "careless",
		confidence: 90,
		at: t1,
	});
	assert.ok(hyperMiss.mastery < carelessMiss.mastery - 0.1, `expected ${hyperMiss.mastery} < ${carelessMiss.mastery} - 0.1`);

	// Partial hint (R1) gives more mastery than R2, and less than unassisted solve
	const partialR1 = updateBkt(base, { outcome: "partial", source: "practice", rung: "R1", at: t1 });
	const partialR2 = updateBkt(base, { outcome: "partial", source: "practice", rung: "R2", at: t1 });
	const cleanSolve = updateBkt(base, { outcome: "correct", source: "practice", at: t1 });
	assert.ok(cleanSolve.mastery > partialR1.mastery);
	assert.ok(partialR1.mastery > partialR2.mastery);
});

test("FSRS-5 satisfies power-law retrievability, stability growth, lapse drop, and outcome mapping", () => {
	// At t = S, FSRS-5 power-law retrievability equals exactly 0.90
	assert.equal(retrievability(10, 10), 0.9);
	assert.equal(retrievability(0, 10), 1);
	assert.ok(retrievability(20, 10) < 0.9);
	assert.equal(Math.round(nextIntervalDays(10, 0.9) * 100) / 100, 10);

	// First review Good -> interval > 1 day; second review after 3 days -> stability grows
	const t0 = "2026-12-01T00:00:00.000Z";
	const r1 = reviewFsrs(initialFsrsState(), 3, t0);
	assert.ok(r1.state.stability > 2);
	assert.equal(r1.state.reps, 1);
	assert.equal(r1.state.lapses, 0);

	const t1 = "2026-12-04T00:00:00.000Z";
	const r2 = reviewFsrs(r1.state, 3, t1);
	assert.ok(r2.state.stability > r1.state.stability * 1.5, "recall after delay should grow stability");

	// Lapse drops stability and increments lapses
	const t2 = "2026-12-10T00:00:00.000Z";
	const r3 = reviewFsrs(r2.state, 1, t2);
	assert.ok(r3.state.stability < r2.state.stability);
	assert.equal(r3.state.lapses, 1);

	// Rating mapping checks
	assert.equal(deriveRatingFromPractice({ outcome: "dismissed", rung: null, missClass: null }), null);
	assert.equal(deriveRatingFromPractice({ outcome: "solved", rung: null, missClass: null, confidence: 95, attempts: 1 })?.rating, 4);
	assert.equal(deriveRatingFromPractice({ outcome: "solved", rung: null, missClass: null, confidence: 30, attempts: 1 })?.rating, 2);
	assert.equal(deriveRatingFromPractice({ outcome: "solvedWithHints", rung: "R4", missClass: "structural" })?.rating, 1);
	assert.equal(deriveRatingFromPractice({ outcome: "solvedWithHints", rung: "R1", missClass: "cue" })?.rating, 2);
	assert.equal(deriveRatingFromQuiz({ correct: false, dontKnow: true }).outcome, "dont_know");
	assert.equal(deriveRatingFromQuiz({ correct: true, confidence: 50 }).rating, 2);
	assert.equal(deriveRatingFromQuiz({ correct: true, confidence: 100 }).rating, 4);
});

test("FIRe upstream traversal decays geometrically, guards cycles, and boosts prerequisite stability", () => {
	// Chain A -> B -> C (plus cycle edge C -> A to test cycle safety)
	const chains = [
		{ premises: ["n_a"], conclusion: "n_b" },
		{ premises: ["n_b"], conclusion: "n_c" },
		{ premises: ["n_c"], conclusion: "n_a" },
	];
	const prereqMap = buildPrerequisiteMap(chains);
	const ancestors = collectUpstreamAncestors("n_c", prereqMap, 4, 3);
	assert.equal(ancestors.length, 2);
	assert.equal(ancestors[0]!.nodeId, "n_b");
	assert.equal(ancestors[0]!.depth, 1);
	assert.equal(ancestors[1]!.nodeId, "n_a");
	assert.equal(ancestors[1]!.depth, 2);
	assert.ok(ancestors[0]!.credit > ancestors[1]!.credit);

	// Full replay with FIRe: solving C after A and B were learned extends A and B stability & due dates
	const props = [
		{ id: "n_a", name: "A", statement: "Base A", provenance: [{ chatId: "ses_1", messageId: "" }] },
		{ id: "n_b", name: "B", statement: "Step B", provenance: [{ chatId: "ses_1", messageId: "" }] },
		{ id: "n_c", name: "C", statement: "Top C", provenance: [{ chatId: "ses_1", messageId: "" }] },
	];
	const dagChains = [
		{ premises: ["n_a"], conclusion: "n_b" },
		{ premises: ["n_b"], conclusion: "n_c" },
	];
	const baseEvents: EvidenceEvent[] = [
		{ id: "ev_1", at: "2026-12-01T10:00:00.000Z", nodeId: "n_a", source: "practice", outcome: "correct", rating: 3 },
		{ id: "ev_2", at: "2026-12-01T10:05:00.000Z", nodeId: "n_b", source: "practice", outcome: "correct", rating: 3 },
	];
	const snapBefore = deriveCognitiveSnapshot({
		propositions: props,
		chains: dagChains,
		evidence: baseEvents,
		misconceptionEvents: [],
		now: "2026-12-03T10:00:00.000Z",
	});
	const snapAfter = deriveCognitiveSnapshot({
		propositions: props,
		chains: dagChains,
		evidence: [
			...baseEvents,
			{ id: "ev_3", at: "2026-12-03T10:00:00.000Z", nodeId: "n_c", source: "practice", outcome: "correct", rating: 4 },
		],
		misconceptionEvents: [],
		now: "2026-12-03T10:00:00.000Z",
	});

	assert.ok(snapAfter.nodes["n_b"]!.fsrs.stability > snapBefore.nodes["n_b"]!.fsrs.stability);
	assert.ok(snapAfter.nodes["n_b"]!.fsrs.implicitReviews > snapBefore.nodes["n_b"]!.fsrs.implicitReviews);
	assert.equal(snapAfter.nodes["n_b"]!.fsrs.lastImplicitCreditFrom, "n_c");
	assert.ok(snapAfter.nodes["n_a"]!.fsrs.stability > snapBefore.nodes["n_a"]!.fsrs.stability);
});

test("calibration analytics, misconception lifecycle, and prerequisite-aware selector work deterministically", () => {
	// Confidence signals
	assert.equal(classifyConfidenceSignal({ correct: false, confidence: 90 }).kind, "hypercorrection");
	assert.equal(classifyConfidenceSignal({ correct: true, confidence: 30 }).kind, "lucky_guess");
	assert.equal(classifyConfidenceSignal({ dontKnow: true }).kind, "honest_gap");

	const events: EvidenceEvent[] = [
		{ id: "e1", at: "2026-12-01T10:00:00.000Z", nodeId: "n_a", source: "quiz", outcome: "incorrect", rating: 1, confidence: 90 },
		{ id: "e2", at: "2026-12-01T10:05:00.000Z", nodeId: "n_b", source: "quiz", outcome: "correct", rating: 2, confidence: 30 },
		{ id: "e3", at: "2026-12-01T10:10:00.000Z", nodeId: "n_c", source: "quiz", outcome: "correct", rating: 4, confidence: 90 },
	];
	const cal = computeCalibrationReport(events);
	assert.equal(cal.sampleSize, 3);
	assert.equal(cal.hypercorrectionCount, 1);
	assert.equal(cal.luckyGuessCount, 1);
	assert.ok(cal.brierScore !== null && cal.brierScore > 0);
	assert.ok(cal.ece !== null && cal.ece >= 0);

	// Misconception lifecycle: record -> resolve -> regress
	const mcEvents: MisconceptionEvent[] = [
		{
			id: "mc_1",
			action: "record",
			at: "2026-12-01T10:00:00.000Z",
			nodeIds: ["n_a"],
			wrongBelief: "Thought implicit evaluates at compile time",
			correction: "Implicit inserts a runtime conversion call at compile time",
			sourceConfidence: 90,
		},
		{ id: "mc_1", action: "resolve", at: "2026-12-02T10:00:00.000Z" },
		{ id: "mc_1", action: "regress", at: "2026-12-03T10:00:00.000Z" },
	];
	const mergedMc = mergeMisconceptionEvents(mcEvents);
	assert.equal(mergedMc.length, 1);
	assert.equal(mergedMc[0]!.status, "regressed");
	assert.equal(mergedMc[0]!.severity, "high");
	assert.equal(mergedMc[0]!.occurrences, 2);

	// Prerequisite-aware selector: n_a has an active misconception and blocks n_b
	const props = [
		{ id: "n_a", name: "Prereq A", statement: "Base A", provenance: [{ chatId: "ses_1", messageId: "" }] },
		{ id: "n_b", name: "Advanced B", statement: "Derived B", provenance: [{ chatId: "ses_1", messageId: "" }] },
		{ id: "n_c", name: "Mastered C", statement: "Other C", provenance: [{ chatId: "ses_1", messageId: "" }] },
	];
	const chains = [{ premises: ["n_a"], conclusion: "n_b" }];
	const snap = deriveCognitiveSnapshot({
		propositions: props,
		chains,
		evidence: [
			{ id: "ev1", at: "2026-12-01T10:00:00.000Z", nodeId: "n_a", source: "practice", outcome: "incorrect", rating: 1, confidence: 90, surfaceSummary: "Compute derivative of sin(2x)" },
			{ id: "ev2", at: "2026-12-01T10:05:00.000Z", nodeId: "n_b", source: "practice", outcome: "incorrect", rating: 1 },
			{ id: "ev3", at: "2026-12-10T10:00:00.000Z", nodeId: "n_c", source: "practice", outcome: "correct", rating: 4, confidence: 100 },
			{ id: "ev4", at: "2026-12-10T10:05:00.000Z", nodeId: "n_c", source: "practice", outcome: "correct", rating: 4, confidence: 100 },
		],
		misconceptionEvents: mcEvents,
		now: "2026-12-11T10:00:00.000Z",
	});

	const queue = selectReviewQueue(snap, props, chains, { limit: 5 });
	assert.equal(queue[0]!.nodeId, "n_a", "weak prerequisite with active misconception must rank #1");
	assert.ok(queue[0]!.reasons.includes("active_misconception"));
	assert.ok(queue[0]!.unblocks.includes("n_b"));
	assert.deepEqual(queue[0]!.recentSurfaces, ["Compute derivative of sin(2x)"]);

	const bRec = queue.find((q) => q.nodeId === "n_b")!;
	assert.equal(bRec.prerequisiteReady, false);
	assert.deepEqual(bRec.blockedBy, ["n_a"]);
});
