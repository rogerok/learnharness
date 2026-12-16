/**
 * FSRS-5 (Free Spaced Repetition Scheduler) with FIRe fractional implicit credit.
 *
 * Implements the standard 19-parameter FSRS-5 power-law forgetting curve and
 * memory stability / difficulty state equations in pure deterministic TypeScript.
 * Browser-safe, zero external dependencies.
 */

import type {
	EvidenceOutcome,
	FsrsRating,
	FsrsState,
	HintRung,
	MissClass,
} from "../contracts/cognitive.ts";

/** Official FSRS-5 default parameter vector (w0..w18). */
export const FSRS5_WEIGHTS = [
	0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
	1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
] as const;

export const FSRS_DECAY = -0.5;
export const FSRS_FACTOR = 19 / 81;
export const DEFAULT_TARGET_RETENTION = 0.9;

const MIN_STABILITY_DAYS = 0.1;
const MAX_STABILITY_DAYS = 3650;
const MS_PER_DAY = 86_400_000;

function clamp(v: number, min: number, max: number): number {
	if (!Number.isFinite(v)) return min;
	return Math.max(min, Math.min(max, v));
}

function round4(v: number): number {
	return Math.round(v * 10000) / 10000;
}

export function initialFsrsState(): FsrsState {
	return {
		stability: 0,
		difficulty: 0,
		reps: 0,
		lapses: 0,
		implicitReviews: 0,
		lastReviewAt: null,
		dueAt: null,
		lastRating: null,
		lastImplicitCreditFrom: null,
	};
}

/**
 * Elapsed days between two ISO timestamps (clamped to >= 0).
 */
export function elapsedDaysBetween(fromIso: string, toIso: string): number {
	const a = Date.parse(fromIso);
	const b = Date.parse(toIso);
	if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
	return Math.max(0, (b - a) / MS_PER_DAY);
}

/**
 * Add fractional days to an ISO timestamp.
 */
export function addDaysIso(fromIso: string, days: number): string {
	const base = Date.parse(fromIso);
	const safeBase = Number.isFinite(base) ? base : Date.now();
	return new Date(safeBase + Math.max(0, days) * MS_PER_DAY).toISOString();
}

/**
 * FSRS-5 power-law forgetting curve:
 *   R(t, S) = (1 + (19/81) * (t / S)) ^ (-0.5)
 * Note: R(S, S) === 0.90 exactly.
 */
export function retrievability(elapsedDays: number, stability: number): number {
	if (stability <= 0) return 0;
	const t = Math.max(0, elapsedDays);
	const r = Math.pow(1 + FSRS_FACTOR * (t / stability), FSRS_DECAY);
	return round4(clamp(r, 0, 1));
}

/**
 * Compute optimal review interval (in days) for desired retention R_target.
 */
export function nextIntervalDays(
	stability: number,
	targetRetention: number = DEFAULT_TARGET_RETENTION,
): number {
	const s = clamp(stability, MIN_STABILITY_DAYS, MAX_STABILITY_DAYS);
	const r = clamp(targetRetention, 0.5, 0.99);
	const raw = (s / FSRS_FACTOR) * (Math.pow(r, 1 / FSRS_DECAY) - 1);
	return round4(clamp(raw, MIN_STABILITY_DAYS, MAX_STABILITY_DAYS));
}

function initStability(rating: FsrsRating): number {
	return clamp(FSRS5_WEIGHTS[rating - 1]!, MIN_STABILITY_DAYS, MAX_STABILITY_DAYS);
}

function initDifficulty(rating: FsrsRating): number {
	const w4 = FSRS5_WEIGHTS[4];
	const w5 = FSRS5_WEIGHTS[5];
	return clamp(w4 - Math.exp(w5 * (rating - 1)) + 1, 1, 10);
}

function nextDifficulty(d: number, rating: FsrsRating): number {
	const w6 = FSRS5_WEIGHTS[6];
	const w7 = FSRS5_WEIGHTS[7];
	const d0Easy = initDifficulty(4);
	const deltaD = -w6 * (rating - 3);
	const linearDamped = d + deltaD * ((10 - d) / 9);
	const meanReverted = w7 * d0Easy + (1 - w7) * linearDamped;
	return round4(clamp(meanReverted, 1, 10));
}

function sameDayStability(s: number, rating: FsrsRating): number {
	const w17 = FSRS5_WEIGHTS[17];
	const w18 = FSRS5_WEIGHTS[18];
	return clamp(s * Math.exp(w17 * (rating - 3 + w18)), MIN_STABILITY_DAYS, MAX_STABILITY_DAYS);
}

function recallStability(d: number, s: number, r: number, rating: 2 | 3 | 4): number {
	const w8 = FSRS5_WEIGHTS[8];
	const w9 = FSRS5_WEIGHTS[9];
	const w10 = FSRS5_WEIGHTS[10];
	const w15 = FSRS5_WEIGHTS[15];
	const w16 = FSRS5_WEIGHTS[16];
	const hardPenalty = rating === 2 ? w15 : 1;
	const easyBonus = rating === 4 ? w16 : 1;
	const growth =
		Math.exp(w8) *
		(11 - d) *
		Math.pow(s, -w9) *
		(Math.exp(w10 * (1 - r)) - 1) *
		hardPenalty *
		easyBonus;
	return clamp(s * (1 + growth), MIN_STABILITY_DAYS, MAX_STABILITY_DAYS);
}

function forgetStability(d: number, s: number, r: number): number {
	const w11 = FSRS5_WEIGHTS[11];
	const w12 = FSRS5_WEIGHTS[12];
	const w13 = FSRS5_WEIGHTS[13];
	const w14 = FSRS5_WEIGHTS[14];
	const sNew =
		w11 *
		Math.pow(d, -w12) *
		(Math.pow(s + 1, w13) - 1) *
		Math.exp(w14 * (1 - r));
	return clamp(Math.min(s, sNew), MIN_STABILITY_DAYS, MAX_STABILITY_DAYS);
}

/**
 * Apply one explicit FSRS-5 review at `nowIso`.
 */
export function reviewFsrs(
	state: FsrsState,
	rating: FsrsRating,
	nowIso: string,
	targetRetention: number = DEFAULT_TARGET_RETENTION,
): { state: FsrsState; intervalDays: number } {
	const isFirst = state.reps === 0 && state.stability <= 0;

	let nextS: number;
	let nextD: number;
	let nextLapses = state.lapses;

	if (isFirst) {
		nextS = initStability(rating);
		nextD = initDifficulty(rating);
		if (rating === 1) nextLapses += 1;
	} else {
		const elapsed = state.lastReviewAt ? elapsedDaysBetween(state.lastReviewAt, nowIso) : 0;
		const r = retrievability(elapsed, state.stability);
		nextD = nextDifficulty(state.difficulty, rating);

		if (rating === 1) {
			nextS = forgetStability(state.difficulty, state.stability, r);
			nextLapses += 1;
		} else if (elapsed < 1) {
			nextS = sameDayStability(state.stability, rating);
		} else {
			nextS = recallStability(state.difficulty, state.stability, r, rating);
		}
	}

	nextS = round4(nextS);
	nextD = round4(nextD);
	const intervalDays = rating === 1 ? Math.min(nextIntervalDays(nextS, targetRetention), 0.5) : nextIntervalDays(nextS, targetRetention);
	const dueAt = addDaysIso(nowIso, intervalDays);

	return {
		state: {
			...state,
			stability: nextS,
			difficulty: nextD,
			reps: state.reps + 1,
			lapses: nextLapses,
			lastReviewAt: nowIso,
			dueAt,
			lastRating: rating,
		},
		intervalDays: round4(intervalDays),
	};
}

/**
 * Apply FIRe fractional implicit repetition credit (`credit` in (0, 1]) to an upstream
 * prerequisite when a downstream proposition is cleanly recalled/applied.
 *
 * - If the prerequisite already has FSRS state, scales the hypothetical Good-review stability
 *   gain by `credit` and extends `dueAt` without ever pulling an already-later due date backward.
 * - If the prerequisite has never been reviewed yet, gently seeds a modest initial stability
 *   proportional to `credit` so it is not treated as completely unlearned, while still coming due
 *   sooner than a directly verified node.
 */
export function applyImplicitFsrsCredit(
	state: FsrsState,
	credit: number,
	nowIso: string,
	fromNodeId: string,
	targetRetention: number = DEFAULT_TARGET_RETENTION,
): FsrsState {
	const c = clamp(credit, 0, 1);
	if (c <= 0) return state;

	if (state.reps === 0 && state.stability <= 0) {
		const seededS = round4(clamp(initStability(3) * c, 0.5, initStability(3)));
		const seededD = round4(initDifficulty(3));
		const interval = nextIntervalDays(seededS, targetRetention);
		return {
			...state,
			stability: seededS,
			difficulty: seededD,
			implicitReviews: state.implicitReviews + 1,
			lastReviewAt: nowIso,
			dueAt: addDaysIso(nowIso, interval),
			lastImplicitCreditFrom: fromNodeId,
		};
	}

	const hypothetical = reviewFsrs(state, 3, nowIso, targetRetention);
	const deltaS = Math.max(0, hypothetical.state.stability - state.stability);
	const nextS = round4(clamp(state.stability + c * deltaS, MIN_STABILITY_DAYS, MAX_STABILITY_DAYS));
	const newInterval = nextIntervalDays(nextS, targetRetention);
	const candidateDueIso = addDaysIso(nowIso, newInterval);

	// Blend due date cleanly: never pull an existing future due date backward.
	const existingDueMs = state.dueAt ? Date.parse(state.dueAt) : 0;
	const candidateDueMs = Date.parse(candidateDueIso);
	const nowMs = Date.parse(nowIso);
	let nextDueAt = candidateDueIso;
	if (Number.isFinite(existingDueMs) && Number.isFinite(candidateDueMs) && Number.isFinite(nowMs)) {
		if (existingDueMs > nowMs) {
			// Advance proportionally between existing due date and full candidate due date.
			const targetMs = Math.max(existingDueMs, existingDueMs + c * Math.max(0, candidateDueMs - existingDueMs));
			nextDueAt = new Date(targetMs).toISOString();
		} else {
			// Was already overdue: grant fractional extension from now.
			nextDueAt = addDaysIso(nowIso, Math.max(0.5, newInterval * Math.max(0.5, c)));
		}
	}

	return {
		...state,
		stability: nextS,
		implicitReviews: state.implicitReviews + 1,
		lastReviewAt: nowIso,
		dueAt: nextDueAt,
		lastImplicitCreditFrom: fromNodeId,
	};
}

/**
 * Mild stability knockback applied to a direct prerequisite when a dependent proposition
 * suffers a structural miss (keeps it surfacing sooner without erasing history).
 */
export function applyKnockbackFsrs(
	state: FsrsState,
	knockbackFactor: number,
	nowIso: string,
	targetRetention: number = DEFAULT_TARGET_RETENTION,
): FsrsState {
	const f = clamp(knockbackFactor, 0, 0.4);
	if (f <= 0 || state.stability <= 0) return state;
	const nextS = round4(clamp(state.stability * (1 - f), MIN_STABILITY_DAYS, MAX_STABILITY_DAYS));
	const baseIso = state.lastReviewAt ?? nowIso;
	const nextDue = addDaysIso(baseIso, nextIntervalDays(nextS, targetRetention));
	return {
		...state,
		stability: nextS,
		dueAt: nextDue,
	};
}

/**
 * Deterministically map LearnHarness practice/teaching results + confidence + hints
 * into canonical (outcome, FSRS rating).
 */
export function deriveRatingFromPractice(input: {
	outcome: "solved" | "solvedWithHints" | "movedOn" | "surrendered" | "dismissed";
	rung: HintRung | null;
	missClass: MissClass | null;
	confidence?: number;
	attempts?: number;
}): { outcome: EvidenceOutcome; rating: FsrsRating } | null {
	if (input.outcome === "dismissed") return null;

	if (input.outcome === "surrendered" || input.outcome === "movedOn") {
		return { outcome: "incorrect", rating: 1 };
	}

	if (input.outcome === "solvedWithHints") {
		if (input.rung === "R0") {
			// Attention redirect only — learner generated the reasoning.
			return { outcome: "correct", rating: input.confidence !== undefined && input.confidence <= 50 ? 2 : 3 };
		}
		if (input.rung === "R1" || input.rung === "R2") {
			return { outcome: "partial", rating: 2 };
		}
		// R3 (proposition named), R4 (move outlined), R5 (worked step) => failed independent retrieval.
		return { outcome: "incorrect", rating: 1 };
	}

	// outcome === "solved"
	const attempts = input.attempts ?? 1;
	if (input.confidence !== undefined && input.confidence <= 50) {
		return { outcome: "correct", rating: 2 };
	}
	if (input.missClass === "careless" || attempts >= 3) {
		return { outcome: "correct", rating: 2 };
	}
	if (attempts <= 1 && input.rung === null && (input.confidence === undefined || input.confidence >= 90)) {
		return { outcome: "correct", rating: input.confidence !== undefined && input.confidence >= 90 ? 4 : 3 };
	}
	return { outcome: "correct", rating: 3 };
}

export function deriveRatingFromQuiz(input: {
	correct: boolean;
	dontKnow?: boolean;
	confidence?: number;
}): { outcome: EvidenceOutcome; rating: FsrsRating } {
	if (input.dontKnow) {
		return { outcome: "dont_know", rating: 1 };
	}
	if (!input.correct) {
		return { outcome: "incorrect", rating: 1 };
	}
	if (input.confidence !== undefined) {
		if (input.confidence <= 50) return { outcome: "correct", rating: 2 };
		if (input.confidence >= 90) return { outcome: "correct", rating: 4 };
	}
	return { outcome: "correct", rating: 3 };
}

export function deriveRatingFromManualOutcome(input: {
	outcome: EvidenceOutcome;
	confidence?: number;
	rung?: HintRung | null;
}): FsrsRating {
	if (input.outcome === "incorrect" || input.outcome === "dont_know") return 1;
	if (input.outcome === "partial") return 2;
	if (input.confidence !== undefined) {
		if (input.confidence <= 50) return 2;
		if (input.confidence >= 90 && !input.rung) return 4;
	}
	return 3;
}
