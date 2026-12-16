import * as fs from "node:fs";
import * as path from "node:path";
import { getDataPaths } from "../config.ts";
import type { EvidenceEvent, MisconceptionEvent } from "../core/contracts/cognitive.ts";
import type { CognitiveStore } from "../core/ports.ts";

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null;
}

const isString = (v: unknown): v is string => typeof v === "string";

const VALID_OUTCOMES = new Set(["correct", "partial", "incorrect", "dont_know"]);
const VALID_SOURCES = new Set(["practice", "quiz", "explain", "probe", "recall", "manual"]);
const VALID_RATINGS = new Set([1, 2, 3, 4]);
const VALID_MC_ACTIONS = new Set(["record", "resolve", "regress"]);

const isEvidenceEvent = (v: unknown): v is EvidenceEvent =>
	isRecord(v) &&
	isString(v.id) &&
	isString(v.at) &&
	isString(v.nodeId) &&
	isString(v.source) &&
	VALID_SOURCES.has(v.source) &&
	isString(v.outcome) &&
	VALID_OUTCOMES.has(v.outcome) &&
	typeof v.rating === "number" &&
	VALID_RATINGS.has(v.rating);

const isMisconceptionEvent = (v: unknown): v is MisconceptionEvent =>
	isRecord(v) &&
	isString(v.id) &&
	isString(v.action) &&
	VALID_MC_ACTIONS.has(v.action) &&
	isString(v.at);

function readJsonl<T>(file: string, guard: (v: unknown) => v is T): T[] {
	let raw: string;
	try {
		raw = fs.readFileSync(file, "utf-8");
	} catch {
		return [];
	}
	const out: T[] = [];
	for (const line of raw.split("\n")) {
		const trimmed = line.trim();
		if (trimmed.length === 0) continue;
		try {
			const parsed: unknown = JSON.parse(trimmed);
			if (guard(parsed)) out.push(parsed);
		} catch {
			// Skip corrupt JSONL line.
		}
	}
	return out;
}

export function createCognitiveStore(dataRoot?: string): CognitiveStore {
	const { cognitiveFiles } = getDataPaths(dataRoot);

	function appendLine<T>(file: string, record: T): void {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.appendFileSync(file, `${JSON.stringify(record)}\n`, "utf-8");
	}

	return {
		appendEvidence(event: EvidenceEvent): void {
			appendLine(cognitiveFiles.evidence, event);
		},
		readEvidence(): EvidenceEvent[] {
			return readJsonl(cognitiveFiles.evidence, isEvidenceEvent);
		},
		appendMisconceptionEvent(event: MisconceptionEvent): void {
			appendLine(cognitiveFiles.misconceptions, event);
		},
		readMisconceptionEvents(): MisconceptionEvent[] {
			return readJsonl(cognitiveFiles.misconceptions, isMisconceptionEvent);
		},
	};
}

export const cognitiveStore: CognitiveStore = createCognitiveStore();
