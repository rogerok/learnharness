/**
 * Cognitive engine contracts — BKT mastery, FSRS-5 spaced repetition,
 * FIRe fractional implicit repetition, confidence calibration, and
 * learner misconceptions.
 *
 * Pure types only (browser-safe, zero store/MCP imports).
 */

export type EvidenceOutcome = "correct" | "partial" | "incorrect" | "dont_know";

export type EvidenceSource = "practice" | "quiz" | "explain" | "probe" | "recall" | "manual";

/** FSRS rating scale: 1=Again, 2=Hard, 3=Good, 4=Easy. */
export type FsrsRating = 1 | 2 | 3 | 4;

export type HintRung = "R0" | "R1" | "R2" | "R3" | "R4" | "R5";

export type MissClass = "cue" | "discrimination" | "execution" | "careless" | "structural";

export type PracticeMode = "recall" | "discrimination" | "composition";

export type EvidenceMode = PracticeMode | "predict" | "check" | "probe";

export type MisconceptionSeverity = "low" | "medium" | "high";

export type MisconceptionStatus = "active" | "repaired" | "regressed";

export type ConfidenceSignalKind =
	| "hypercorrection"
	| "lucky_guess"
	| "well_calibrated_hit"
	| "well_calibrated_miss"
	| "honest_gap"
	| "neutral";

export interface ConfidenceSignal {
	kind: ConfidenceSignalKind;
	confidence?: number;
	correct?: boolean;
	message?: string;
}

/** One persisted observation of learner performance on a knowledge-graph node. */
export interface EvidenceEvent {
	id: string;
	at: string;
	nodeId: string;
	source: EvidenceSource;
	outcome: EvidenceOutcome;
	rating: FsrsRating;
	/** Learner's stated confidence (0-100) before reveal, when captured. */
	confidence?: number;
	rung?: HintRung | null;
	missClass?: MissClass | null;
	mode?: EvidenceMode;
	sessionId?: string;
	itemId?: string;
	attempts?: number;
	/** Compact fingerprint/summary of the tested surface (for anti-memorization). */
	surfaceSummary?: string;
}

/** Append-only ledger line for misconceptions (replayed deterministically by id). */
export interface MisconceptionEvent {
	id: string;
	action: "record" | "resolve" | "regress";
	at: string;
	nodeIds?: string[];
	topic?: string;
	wrongBelief?: string;
	correction?: string;
	severity?: MisconceptionSeverity;
	sourceConfidence?: number;
	sessionId?: string;
	evidenceId?: string;
}

/** Merged current state of one learner misconception. */
export interface MisconceptionRecord {
	id: string;
	nodeIds: string[];
	topic?: string;
	wrongBelief: string;
	correction: string;
	severity: MisconceptionSeverity;
	status: MisconceptionStatus;
	occurrences: number;
	sourceConfidence?: number;
	sessionId?: string;
	evidenceIds: string[];
	createdAt: string;
	updatedAt: string;
	repairedAt?: string;
}

export interface BktParameters {
	pInit: number;
	pTransit: number;
	pGuess: number;
	pSlip: number;
}

export interface BktState {
	/** Latent probability P(L_t) in [0.01, 0.99] that the learner masters this proposition. */
	mastery: number;
	observations: number;
	correctCount: number;
	partialCount: number;
	incorrectCount: number;
	lastUpdatedAt: string | null;
}

export interface FsrsState {
	/** Memory stability in days (interval at which retrievability drops to 90%). */
	stability: number;
	/** Item difficulty in [1, 10]. */
	difficulty: number;
	/** Count of explicit reviews. */
	reps: number;
	/** Count of lapses (Again after having been learned). */
	lapses: number;
	/** Count of FIRe fractional implicit reviews credited from downstream nodes. */
	implicitReviews: number;
	lastReviewAt: string | null;
	dueAt: string | null;
	lastRating: FsrsRating | null;
	lastImplicitCreditFrom: string | null;
}

export interface CalibrationBucket {
	label: string;
	minConfidence: number;
	maxConfidence: number;
	count: number;
	meanConfidence: number;
	accuracy: number;
	gap: number;
}

export interface CalibrationReport {
	sampleSize: number;
	/** Mean squared probability error in [0, 1]; lower is better (0 = perfect, 0.25 = coin flip). */
	brierScore: number | null;
	/** Expected Calibration Error in [0, 1]; lower is better. */
	ece: number | null;
	/** Mean(confidence - accuracy) in [-1, 1]; positive = overconfident, negative = underconfident. */
	overconfidenceBias: number | null;
	accuracy: number | null;
	meanConfidence: number | null;
	hypercorrectionCount: number;
	luckyGuessCount: number;
	buckets: CalibrationBucket[];
}

export type NodeCognitiveStatus = "unassessed" | "misconception" | "fragile" | "due" | "mastered";

export interface NodeCognitiveState {
	nodeId: string;
	status: NodeCognitiveStatus;
	bkt: BktState;
	fsrs: FsrsState;
	/** Current recall probability R(t, S) in [0, 1] at evaluation timestamp, or null if never scheduled. */
	retrievability: number | null;
	/** Combined readiness: bkt.mastery * (retrievability ?? 1). */
	effectiveMastery: number;
	isDue: boolean;
	overdueDays: number;
	prerequisiteReady: boolean;
	weakPrerequisites: string[];
	activeMisconceptions: MisconceptionRecord[];
	repairedMisconceptions: MisconceptionRecord[];
	recentSurfaces: string[];
	calibration: CalibrationReport;
}

export interface CognitiveSummary {
	totalNodes: number;
	masteredCount: number;
	dueCount: number;
	fragileCount: number;
	unassessedCount: number;
	activeMisconceptionsCount: number;
	dueNodeIds: string[];
	calibration: CalibrationReport;
}

export interface CognitiveSnapshot {
	evaluatedAt: string;
	nodes: Record<string, NodeCognitiveState>;
	misconceptions: MisconceptionRecord[];
	summary: CognitiveSummary;
}

export type ReviewReason =
	| "active_misconception"
	| "overdue"
	| "prerequisite_for_due"
	| "below_mastery"
	| "unassessed";

export interface ReviewRecommendation {
	nodeId: string;
	name: string;
	statement: string;
	priority: number;
	status: NodeCognitiveStatus;
	recommendedMode: PracticeMode;
	reasons: ReviewReason[];
	mastery: number;
	retrievability: number | null;
	effectiveMastery: number;
	overdueDays: number;
	dueAt: string | null;
	prerequisiteReady: boolean;
	blockedBy: string[];
	unblocks: string[];
	activeMisconceptions: Array<{
		id: string;
		wrongBelief: string;
		correction: string;
		severity: MisconceptionSeverity;
	}>;
	recentSurfaces: string[];
}

export interface FireCreditEntry {
	nodeId: string;
	depth: number;
	credit: number;
	stabilityBefore: number;
	stabilityAfter: number;
	dueAfter: string | null;
}

export interface NodeUpdateDelta {
	nodeId: string;
	name: string;
	rating: FsrsRating;
	masteryBefore: number;
	masteryAfter: number;
	retrievabilityAfter: number | null;
	stabilityAfter: number;
	dueAfter: string | null;
	intervalDays: number;
	calibrationSignal: ConfidenceSignal;
	fireCredits: FireCreditEntry[];
	suspectedWeakPrerequisites: Array<{
		nodeId: string;
		name: string;
		mastery: number;
		retrievability: number | null;
	}>;
}
