import * as fs from "node:fs";
import * as path from "node:path";
import { getDataPaths } from "../config.ts";
import { createGraphFormat } from "./graph-format.ts";
import { removeLeftoverTemps, writeFileAtomicSync } from "./atomic-write.ts";
import type {
	CoverageEntry,
	ExtractionRunUsage,
	GraphChain,
	GraphNode,
	NotesSource,
	Position,
	ProvenancePoint,
	SessionCheckpoint,
} from "../core/contracts.ts";
import type { GraphStore } from "../core/ports.ts";

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null;
}

const isString = (v: unknown): v is string => typeof v === "string";

const isProvenancePoint = (v: unknown): v is ProvenancePoint =>
	isRecord(v) && isString(v.chatId) && isString(v.messageId);

const isGraphNode = (v: unknown): v is GraphNode =>
	isRecord(v) &&
	isString(v.id) &&
	isString(v.name) &&
	isString(v.statement) &&
	Array.isArray(v.aliases) &&
	v.aliases.every(isString) &&
	isString(v.createdAt) &&
	Array.isArray(v.provenance) &&
	v.provenance.every(isProvenancePoint);

const isGraphChain = (v: unknown): v is GraphChain =>
	isRecord(v) &&
	isString(v.id) &&
	Array.isArray(v.premises) &&
	v.premises.length > 0 &&
	v.premises.every(isString) &&
	isString(v.conclusion) &&
	Array.isArray(v.provenance) &&
	v.provenance.every(isProvenancePoint) &&
	isString(v.createdAt);

const isCheckpoint = (v: unknown): v is SessionCheckpoint =>
	isRecord(v) && isString(v.chatId) && isString(v.foldedAt);

const isCoverageEntry = (v: unknown): v is CoverageEntry =>
	isRecord(v) && isString(v.chatId) && isString(v.fp) && typeof v.tokens === "number" && isString(v.foldedAt);

const isPosition = (v: unknown): v is Position =>
	isRecord(v) && typeof v.x === "number" && Number.isFinite(v.x) && typeof v.y === "number" && Number.isFinite(v.y);

const isNotesSource = (v: unknown): v is NotesSource =>
	isRecord(v) && isString(v.id) && isString(v.filePath) && isString(v.importedAt);

function readRawLines(file: string): unknown[] {
	let raw: string;
	try {
		raw = fs.readFileSync(file, "utf-8");
	} catch {
		return [];
	}
	const out: unknown[] = [];
	for (const line of raw.split("\n")) {
		const trimmed = line.trim();
		if (trimmed.length === 0) continue;
		try {
			out.push(JSON.parse(trimmed));
		} catch {
			// Skip corrupt JSONL line.
		}
	}
	return out;
}

export function createGraphStore(dataRoot?: string): GraphStore {
	const paths = getDataPaths(dataRoot);
	const { ledgerFiles, positionsFile, sourcesFile, graph } = paths;
	const { assertGraphFormat, ensureGraphFormat } = createGraphFormat(dataRoot);

	for (const legacy of ["edges.jsonl", "events.jsonl"]) {
		const file = path.join(graph, legacy);
		try {
			if (fs.existsSync(file)) fs.rmSync(file);
		} catch {
			// Ignore cleanup failures.
		}
	}

	function appendLine<T>(file: string, record: T): void {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		ensureGraphFormat();
		fs.appendFileSync(file, `${JSON.stringify(record)}\n`, "utf-8");
	}

	function readValid<T>(file: string, isValid: (v: unknown) => v is T): T[] {
		assertGraphFormat();
		return readRawLines(file).filter(isValid);
	}

	function readSourceMap(): Record<string, NotesSource> {
		assertGraphFormat();
		let raw: string;
		try {
			raw = fs.readFileSync(sourcesFile, "utf-8");
		} catch {
			return {};
		}
		try {
			const parsed: unknown = JSON.parse(raw);
			if (!isRecord(parsed)) return {};
			const out: Record<string, NotesSource> = {};
			for (const [id, value] of Object.entries(parsed)) {
				if (isNotesSource(value)) out[id] = value;
			}
			return out;
		} catch {
			return {};
		}
	}

	function writeSourceMap(map: Record<string, NotesSource>): void {
		fs.mkdirSync(path.dirname(sourcesFile), { recursive: true });
		ensureGraphFormat();
		writeFileAtomicSync(sourcesFile, JSON.stringify(map, null, "\t"), { allowInPlaceFallback: true });
	}

	function readPositionMap(): Record<string, Position> {
		let raw: string;
		try {
			raw = fs.readFileSync(positionsFile, "utf-8");
		} catch {
			return {};
		}
		try {
			const parsed: unknown = JSON.parse(raw);
			if (!isRecord(parsed) || !isRecord(parsed.positions)) return {};
			const out: Record<string, Position> = {};
			for (const [id, value] of Object.entries(parsed.positions)) {
				if (isPosition(value)) out[id] = { x: value.x, y: value.y };
			}
			return out;
		} catch {
			return {};
		}
	}

	function writePositionMap(positions: Record<string, Position>): void {
		fs.mkdirSync(path.dirname(positionsFile), { recursive: true });
		writeFileAtomicSync(
			positionsFile,
			JSON.stringify({ positions, updatedAt: new Date().toISOString() }, null, "\t"),
		);
	}

	return {
		appendNode(node: GraphNode): void {
			appendLine(ledgerFiles.nodes, node);
		},
		readNodes(): GraphNode[] {
			return readValid(ledgerFiles.nodes, isGraphNode);
		},
		appendChain(assertion: GraphChain): void {
			appendLine(ledgerFiles.chains, assertion);
		},
		readChains(): GraphChain[] {
			return readValid(ledgerFiles.chains, isGraphChain);
		},
		appendCheckpoint(checkpoint: SessionCheckpoint): void {
			appendLine(ledgerFiles.sessions, checkpoint);
		},
		readCheckpoints(): SessionCheckpoint[] {
			return readValid(ledgerFiles.sessions, isCheckpoint);
		},
		appendCoverage(entry: CoverageEntry): void {
			appendLine(ledgerFiles.coverage, entry);
		},
		readCoverage(): CoverageEntry[] {
			return readValid(ledgerFiles.coverage, isCoverageEntry);
		},
		upsertSource(source: NotesSource): void {
			const all = readSourceMap();
			const prev = all[source.id];
			all[source.id] = prev ? { ...source, extractions: prev.extractions } : source;
			writeSourceMap(all);
		},
		readSources(): NotesSource[] {
			return Object.values(readSourceMap());
		},
		deleteSources(ids: ReadonlySet<string>): number {
			if (ids.size === 0) return 0;
			const all = readSourceMap();
			let removed = 0;
			for (const id of ids) {
				if (Object.hasOwn(all, id)) {
					delete all[id];
					removed++;
				}
			}
			if (removed === 0) return 0;
			writeFileAtomicSync(sourcesFile, JSON.stringify(all, null, "\t"));
			removeLeftoverTemps(sourcesFile);
			return removed;
		},
		appendSourceUsage(id: string, entry: ExtractionRunUsage): void {
			const all = readSourceMap();
			const source = all[id];
			if (!source) return;
			source.extractions = source.extractions?.some((r) => r.startedAt === entry.startedAt)
				? source.extractions
				: [...(source.extractions ?? []), entry];
			writeSourceMap(all);
		},
		readPositions(): Record<string, Position> {
			return readPositionMap();
		},
		writePositions(positions: Record<string, Position>): void {
			writePositionMap(positions);
		},
		rewriteLedgers(next): void {
			const files = {
				nodes: ledgerFiles.nodes,
				chains: ledgerFiles.chains,
				coverage: ledgerFiles.coverage,
				checkpoints: ledgerFiles.sessions,
			} as const;
			for (const [key, records] of Object.entries(next) as [keyof typeof files, unknown[]][]) {
				const file = files[key];
				fs.mkdirSync(path.dirname(file), { recursive: true });
				const body =
					records.map((record) => JSON.stringify(record)).join("\n") +
					(records.length > 0 ? "\n" : "");
				writeFileAtomicSync(file, body);
				removeLeftoverTemps(file);
			}
		},
	};
}

export const graphStore: GraphStore = createGraphStore();
