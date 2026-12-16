import * as fs from "node:fs";
import * as path from "node:path";
import { randomBytes } from "node:crypto";
import { getDataPaths } from "../config.ts";
import type { PlanTree, ProbeAssessment } from "../core/contracts.ts";
import type { ChatMetadata, ChatStore } from "../core/ports.ts";
import type { QuestionAnswerData, QuestionData } from "../core/question-core.ts";
import { removeLeftoverTemps, writeFileAtomicSync } from "./atomic-write.ts";

export type SessionKind = "teaching" | "practice";
export type SessionPhase = "probing" | "planning" | "teaching" | "practicing";

export type QuestionToolName = "probe" | "recall" | "quiz" | "explain" | "ask_user_question";

export interface PendingQuestionState {
	id: string;
	tool: QuestionToolName;
	phase: "probe" | "teach";
	nodeId?: string;
	/** Optional linked knowledge-graph proposition IDs for automatic BKT/FSRS updates. */
	graphNodeIds?: string[];
	data: QuestionData;
}

export interface AnsweredQuestionRecord {
	id: string;
	tool: QuestionToolName;
	phase?: "probe" | "teach";
	nodeId?: string;
	graphNodeIds?: string[];
	questionData?: QuestionData;
	answer: QuestionAnswerData;
}

export interface ActiveProblemState {
	id: string;
	statement: string;
	mode: "recall" | "discrimination" | "composition";
	target?: string[];
	/** Server-only commitment — never sent to client UI until conclude! */
	modelSolution: string;
	createdAt: string;
	attempts: Array<{
		at: string;
		thinking: string;
		claimedAnswer?: string;
		confidence?: number;
	}>;
}

export interface ConcludedProblemRecord {
	id: string;
	statement: string;
	mode: "recall" | "discrimination" | "composition";
	target?: string[];
	modelSolution: string;
	outcome: "solved" | "solvedWithHints" | "movedOn" | "surrendered" | "dismissed";
	verdict: string;
	rung: "R0" | "R1" | "R2" | "R3" | "R4" | "R5" | null;
	missClass: "cue" | "discrimination" | "execution" | "careless" | "structural" | null;
	retest: boolean;
	confidence?: number;
	attempts?: ActiveProblemState["attempts"];
	concludedAt: string;
}

export interface SessionRecord {
	id: string;
	kind: SessionKind;
	title: string;
	goal?: string;
	phase: SessionPhase;
	probeAssessment?: ProbeAssessment;
	tree?: PlanTree;
	/** Ordered list of nodeIds targeted by quiz/explain calls (for derivePlanStatusesFromNodeIds). */
	nodeHistory: string[];
	pendingQuestion?: PendingQuestionState;
	answeredQuestions: AnsweredQuestionRecord[];
	activeProblem?: ActiveProblemState;
	concludedProblems: ConcludedProblemRecord[];
	selectedNodeIds?: string[];
	createdAt: string;
	updatedAt: string;
}

export interface SessionStore extends ChatStore {
	createSession(init: {
		kind: SessionKind;
		title: string;
		goal?: string;
		selectedNodeIds?: string[];
	}): SessionRecord;
	getSession(id: string): SessionRecord | null;
	saveSession(record: SessionRecord): SessionRecord;
	listSessions(): SessionRecord[];
	deleteSession(id: string): boolean;
}

function newSessionId(): string {
	return `ses_${randomBytes(6).toString("hex")}`;
}

function isSafeSessionId(id: string): boolean {
	return /^[a-zA-Z0-9_-]+$/.test(id);
}

export function createSessionStore(dataRoot?: string): SessionStore {
	const sessionsDir = getDataPaths(dataRoot).sessions;

	function sessionFile(id: string): string {
		if (!isSafeSessionId(id)) {
			throw new Error(`Invalid session id "${id}"`);
		}
		return path.join(sessionsDir, `${id}.json`);
	}

	function getSession(id: string): SessionRecord | null {
		if (!isSafeSessionId(id)) return null;
		let raw: string;
		try {
			raw = fs.readFileSync(sessionFile(id), "utf-8");
		} catch {
			return null;
		}
		try {
			const parsed = JSON.parse(raw) as SessionRecord;
			if (!parsed || typeof parsed.id !== "string") return null;
			return parsed;
		} catch {
			return null;
		}
	}

	function saveSession(record: SessionRecord): SessionRecord {
		fs.mkdirSync(sessionsDir, { recursive: true });
		const updated: SessionRecord = {
			...record,
			updatedAt: new Date().toISOString(),
		};
		writeFileAtomicSync(sessionFile(updated.id), JSON.stringify(updated, null, "\t") + "\n");
		return updated;
	}

	function listSessions(): SessionRecord[] {
		let entries: string[];
		try {
			entries = fs.readdirSync(sessionsDir);
		} catch {
			return [];
		}
		const sessions: SessionRecord[] = [];
		for (const name of entries) {
			if (!name.endsWith(".json")) continue;
			const id = name.slice(0, -".json".length);
			const s = getSession(id);
			if (s) sessions.push(s);
		}
		return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
	}

	return {
		createSession(init): SessionRecord {
			const now = new Date().toISOString();
			const record: SessionRecord = {
				id: newSessionId(),
				kind: init.kind,
				title: init.title.trim() || (init.kind === "teaching" ? "Teaching session" : "Practice session"),
				...(init.goal ? { goal: init.goal } : {}),
				phase: init.kind === "teaching" ? "probing" : "practicing",
				nodeHistory: [],
				answeredQuestions: [],
				concludedProblems: [],
				...(init.selectedNodeIds?.length ? { selectedNodeIds: init.selectedNodeIds } : {}),
				createdAt: now,
				updatedAt: now,
			};
			return saveSession(record);
		},
		getSession,
		saveSession,
		listSessions,
		deleteSession(id: string): boolean {
			if (!isSafeSessionId(id)) return false;
			const file = sessionFile(id);
			try {
				fs.rmSync(file);
				removeLeftoverTemps(file);
				return true;
			} catch {
				return false;
			}
		},
		getChat(id: string): ChatMetadata | null {
			const s = getSession(id);
			if (!s) return null;
			return {
				id: s.id,
				title: s.title,
				createdAt: s.createdAt,
				updatedAt: s.updatedAt,
			};
		},
		listChats(): ChatMetadata[] {
			return listSessions().map((s) => ({
				id: s.id,
				title: s.title,
				createdAt: s.createdAt,
				updatedAt: s.updatedAt,
			}));
		},
	};
}

export const sessionStore: SessionStore = createSessionStore();
