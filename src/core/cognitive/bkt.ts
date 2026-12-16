/**
 * Bayesian Knowledge Tracing (BKT) with confidence-calibrated likelihood modulation,
 * hint-rung partial evidence, and FIRe implicit credit.
 *
 * Pure deterministic math — browser-safe, zero IO.
 */

import type {
	BktParameters,
	BktState,
	EvidenceOutcome,
	EvidenceSource,
	HintRung,
	MissClass,
} from "../contracts/cognitive.ts";

export const BKT_MASTERY_THRESHOLD = 0.85;
export const BKT_PREREQ_THRESHOLD = 0.65;
export const BKT_MIN_PROB = 0.01;
export const BKT_MAX_PROB = 0.99;

export const BKT_DEFAULTS: Readonly<BktParameters> = {
	pInit: 0.2,
	pTransit: 0.18,
	pGuess: 0.2,
	pSlip: 0.1,
};

function clampProb(p: number): number {
	if (!Number.isFinite(p)) return BKT_DEFAULTS.pInit;
	return Math.max(BKT_MIN_PROB, Math.min(BKT_MAX_PROB, p));
}

export function initialBktState(priorMastery: number = BKT_DEFAULTS.pInit): BktState {
	return {
		mastery: clampProb(priorMastery),
		observations: 0,
		correctCount: 0,
		partialCount: 0,
		incorrectCount: 0,
		lastUpdatedAt: null,
	};
}

export interface BktObservationInput {
	outcome: EvidenceOutcome;
	source: EvidenceSource;
	at: string;
	confidence?: number;
	rung?: HintRung | null;
	missClass?: MissClass | null;
}

/**
 * Derive effective BKT parameters for a single observation based on assessment format,
 * confidence calibration, hint rung, and miss classification.
 */
export function effectiveBktParameters(input: BktObservationInput): {
	pGuess: number;
	pSlip: number;
	pTransit: number;
	partialWeight: number;
} {
	const isMultipleChoice = input.source === "quiz" || input.source === "probe";
	let pGuess = isMultipleChoice ? 0.22 : 0.06;
	let pSlip = 0.1;
	let pTransit = input.source === "practice" ? 0.2 : 0.18;

	// Careless execution slips should not destroy mastery as harshly as structural gaps.
	if (input.missClass === "careless") {
		pSlip = 0.22;
	} else if (input.missClass === "structural") {
		pSlip = 0.05;
		pTransit = 0.14;
	}

	// Honest "I don't know" carries very low slip probability.
	if (input.outcome === "dont_know") {
		pSlip = 0.03;
	}

	// Confidence modulation (0-100):
	// - Low confidence on a hit => lucky guess damping (higher effective P(G)).
	// - High confidence on a hit => stronger confirmation (lower effective P(G)).
	// - High confidence on a miss => hypercorrection / active misconception signal (lower effective P(S)).
	if (input.confidence !== undefined && Number.isFinite(input.confidence)) {
		const c = Math.max(0, Math.min(100, input.confidence));
		if (input.outcome === "correct") {
			if (c <= 30) {
				pGuess = Math.max(pGuess, isMultipleChoice ? 0.6 : 0.45);
			} else if (c <= 50) {
				pGuess = Math.max(pGuess, isMultipleChoice ? 0.45 : 0.3);
			} else if (c >= 90) {
				pGuess = Math.min(pGuess, isMultipleChoice ? 0.1 : 0.03);
			}
		} else if (input.outcome === "incorrect" && input.missClass !== "careless") {
			if (c >= 70) {
				pSlip = Math.min(pSlip, 0.04);
			}
		}
	}

	// Partial credit weight for hint-assisted solves.
	let partialWeight = 0.5;
	if (input.outcome === "partial") {
		if (input.rung === "R0") partialWeight = 0.75;
		else if (input.rung === "R1") partialWeight = 0.6;
		else if (input.rung === "R2") partialWeight = 0.42;
		else partialWeight = 0.5;
		pTransit = 0.22;
	}

	return { pGuess, pSlip, pTransit, partialWeight };
}

/**
 * Perform one Bayesian Knowledge Tracing update step.
 */
export function updateBkt(state: BktState, input: BktObservationInput): BktState {
	const prior = clampProb(state.mastery);
	const { pGuess, pSlip, pTransit, partialWeight } = effectiveBktParameters(input);

	let posterior: number;
	if (input.outcome === "correct") {
		const num = prior * (1 - pSlip);
		const den = num + (1 - prior) * pGuess;
		posterior = den > 0 ? num / den : prior;
	} else if (input.outcome === "partial") {
		const likeKnown = partialWeight * (1 - pSlip) + (1 - partialWeight) * pSlip;
		const likeUnknown = partialWeight * pGuess + (1 - partialWeight) * (1 - pGuess);
		const num = prior * likeKnown;
		const den = num + (1 - prior) * likeUnknown;
		posterior = den > 0 ? num / den : prior;
	} else {
		// incorrect or dont_know
		const num = prior * pSlip;
		const den = num + (1 - prior) * (1 - pGuess);
		posterior = den > 0 ? num / den : prior;
	}

	// Learning transition: P(L_t) = P(L_{t-1}|O) + (1 - P(L_{t-1}|O)) * P(T)
	// For misses, keep transition gentle so a failed attempt cannot inflate mastery above prior.
	const effectiveTransit =
		input.outcome === "incorrect" || input.outcome === "dont_know"
			? Math.min(pTransit * 0.35, 0.06)
			: pTransit;

	const nextMastery = clampProb(posterior + (1 - posterior) * effectiveTransit);

	return {
		mastery: Math.round(nextMastery * 10000) / 10000,
		observations: state.observations + 1,
		correctCount: state.correctCount + (input.outcome === "correct" ? 1 : 0),
		partialCount: state.partialCount + (input.outcome === "partial" ? 1 : 0),
		incorrectCount:
			state.incorrectCount + (input.outcome === "incorrect" || input.outcome === "dont_know" ? 1 : 0),
		lastUpdatedAt: input.at,
	};
}

/**
 * Apply FIRe fractional implicit mastery reinforcement to an upstream prerequisite
 * when a downstream node is solved cleanly. Bounded so implicit credit alone caps at 0.90.
 */
export function applyImplicitBktCredit(state: BktState, credit: number, at: string): BktState {
	const c = Math.max(0, Math.min(1, credit));
	if (c <= 0) return state;
	const cap = 0.9;
	if (state.mastery >= cap) return { ...state, lastUpdatedAt: state.lastUpdatedAt ?? at };
	const lift = (cap - state.mastery) * (0.28 * c);
	const next = Math.min(cap, clampProb(state.mastery + lift));
	return {
		...state,
		mastery: Math.round(next * 10000) / 10000,
		lastUpdatedAt: at,
	};
}

/**
 * Apply a mild BKT caution knockback to a direct prerequisite when a dependent node
 * suffers a structural miss.
 */
export function applyStructuralKnockbackBkt(state: BktState, factor: number, at: string): BktState {
	const f = Math.max(0, Math.min(0.35, factor));
	if (f <= 0 || state.observations === 0) return state;
	const next = clampProb(state.mastery * (1 - f));
	return {
		...state,
		mastery: Math.round(next * 10000) / 10000,
		lastUpdatedAt: at,
	};
}
