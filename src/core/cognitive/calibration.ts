/**
 * Confidence calibration analytics (Brier score, ECE, overconfidence bias,
 * hypercorrection detection, and lucky-guess detection).
 *
 * Pure deterministic calculations — browser-safe.
 */

import type {
	CalibrationBucket,
	CalibrationReport,
	ConfidenceSignal,
	EvidenceEvent,
} from "../contracts/cognitive.ts";

const BUCKET_DEFS: ReadonlyArray<{ label: string; min: number; max: number }> = [
	{ label: "0-30%", min: 0, max: 30 },
	{ label: "31-60%", min: 31, max: 60 },
	{ label: "61-85%", min: 61, max: 85 },
	{ label: "86-100%", min: 86, max: 100 },
];

function round4(v: number): number {
	return Math.round(v * 10000) / 10000;
}

/**
 * Classify a single graded answer's confidence calibration signal.
 */
export function classifyConfidenceSignal(input: {
	correct?: boolean;
	dontKnow?: boolean;
	confidence?: number;
}): ConfidenceSignal {
	if (input.dontKnow) {
		return {
			kind: "honest_gap",
			correct: false,
			message: "Honest 'I don't know' — treat as a clean prerequisite/recall gap, not a misconception.",
		};
	}
	if (input.correct === undefined || input.confidence === undefined || !Number.isFinite(input.confidence)) {
		return { kind: "neutral", correct: input.correct, confidence: input.confidence };
	}

	const c = Math.max(0, Math.min(100, Math.round(input.confidence)));

	if (!input.correct && c >= 70) {
		return {
			kind: "hypercorrection",
			confidence: c,
			correct: false,
			message:
				`High-confidence miss (${c}% confidence) — strong active misconception signal (hypercorrection). ` +
				"Diagnose the false mental model and record it via cognitive_record_misconception.",
		};
	}
	if (input.correct && c <= 50) {
		return {
			kind: "lucky_guess",
			confidence: c,
			correct: true,
			message:
				`Low-confidence hit (${c}% confidence) — possible lucky guess or shaky intuition. ` +
				"BKT damped mastery gain; verify reasoning before treating as solid.",
		};
	}
	if (input.correct && c >= 70) {
		return {
			kind: "well_calibrated_hit",
			confidence: c,
			correct: true,
		};
	}
	if (!input.correct && c <= 50) {
		return {
			kind: "well_calibrated_miss",
			confidence: c,
			correct: false,
		};
	}
	return { kind: "neutral", confidence: c, correct: input.correct };
}

/**
 * Compute Brier score, Expected Calibration Error (ECE), overconfidence bias,
 * hypercorrection misses, and lucky guesses across a set of evidence events.
 */
export function computeCalibrationReport(events: ReadonlyArray<EvidenceEvent>): CalibrationReport {
	const samples: Array<{ cProb: number; cPct: number; y: number }> = [];
	let hypercorrectionCount = 0;
	let luckyGuessCount = 0;

	for (const ev of events) {
		if (ev.outcome === "dont_know") continue;
		if (ev.confidence === undefined || !Number.isFinite(ev.confidence)) continue;
		const cPct = Math.max(0, Math.min(100, ev.confidence));
		const cProb = cPct / 100;
		const y = ev.outcome === "correct" ? 1 : ev.outcome === "partial" ? 0.5 : 0;

		samples.push({ cProb, cPct, y });
		if (ev.outcome === "incorrect" && cPct >= 70) hypercorrectionCount += 1;
		if (ev.outcome === "correct" && cPct <= 50) luckyGuessCount += 1;
	}

	const n = samples.length;
	if (n === 0) {
		return {
			sampleSize: 0,
			brierScore: null,
			ece: null,
			overconfidenceBias: null,
			accuracy: null,
			meanConfidence: null,
			hypercorrectionCount: 0,
			luckyGuessCount: 0,
			buckets: BUCKET_DEFS.map((b) => ({
				label: b.label,
				minConfidence: b.min,
				maxConfidence: b.max,
				count: 0,
				meanConfidence: 0,
				accuracy: 0,
				gap: 0,
			})),
		};
	}

	let brierSum = 0;
	let confSum = 0;
	let accSum = 0;
	for (const s of samples) {
		const diff = s.cProb - s.y;
		brierSum += diff * diff;
		confSum += s.cProb;
		accSum += s.y;
	}

	let eceSum = 0;
	const buckets: CalibrationBucket[] = BUCKET_DEFS.map((b) => {
		const inBucket = samples.filter((s) => s.cPct >= b.min && s.cPct <= b.max);
		if (inBucket.length === 0) {
			return {
				label: b.label,
				minConfidence: b.min,
				maxConfidence: b.max,
				count: 0,
				meanConfidence: 0,
				accuracy: 0,
				gap: 0,
			};
		}
		const bConf = inBucket.reduce((acc, s) => acc + s.cProb, 0) / inBucket.length;
		const bAcc = inBucket.reduce((acc, s) => acc + s.y, 0) / inBucket.length;
		const gap = bConf - bAcc;
		eceSum += (inBucket.length / n) * Math.abs(gap);
		return {
			label: b.label,
			minConfidence: b.min,
			maxConfidence: b.max,
			count: inBucket.length,
			meanConfidence: round4(bConf),
			accuracy: round4(bAcc),
			gap: round4(gap),
		};
	});

	const meanConfidence = confSum / n;
	const accuracy = accSum / n;

	return {
		sampleSize: n,
		brierScore: round4(brierSum / n),
		ece: round4(eceSum),
		overconfidenceBias: round4(meanConfidence - accuracy),
		accuracy: round4(accuracy),
		meanConfidence: round4(meanConfidence),
		hypercorrectionCount,
		luckyGuessCount,
		buckets,
	};
}
