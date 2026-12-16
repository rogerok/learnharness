import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.basename(HERE) === "dist" ? path.dirname(HERE) : path.dirname(HERE);

/**
 * Resolve mutable data directory:
 * 1. Explicit LH_DATA_DIR (tests, custom setups, or mcp_config.json env)
 * 2. Antigravity plugin persistent data directory (PLUGIN_DATA)
 * 3. Fallback ./data inside repository root
 */
export function resolveDataDir(): string {
	const raw = process.env.LH_DATA_DIR?.trim() || process.env.PLUGIN_DATA?.trim();
	if (raw && !raw.includes("${")) {
		return path.resolve(raw);
	}
	return path.join(ROOT, "data");
}

export function getDataPaths(dataRoot: string = resolveDataDir()) {
	const graphDir = path.join(dataRoot, "graph");
	const cognitiveDir = path.join(dataRoot, "cognitive");
	return {
		root: ROOT,
		data: dataRoot,
		sessions: path.join(dataRoot, "sessions"),
		sandboxes: path.join(dataRoot, "sandboxes"),
		graph: graphDir,
		cognitive: cognitiveDir,
		ledgerFiles: {
			nodes: path.join(graphDir, "nodes.jsonl"),
			chains: path.join(graphDir, "chains.jsonl"),
			sessions: path.join(graphDir, "sessions.jsonl"),
			coverage: path.join(graphDir, "coverage.jsonl"),
		},
		cognitiveFiles: {
			evidence: path.join(cognitiveDir, "evidence.jsonl"),
			misconceptions: path.join(cognitiveDir, "misconceptions.jsonl"),
		},
		sourcesFile: path.join(graphDir, "sources.json"),
		sourceOrganizationFile: path.join(graphDir, "source-organization.json"),
		positionsFile: path.join(graphDir, "positions.json"),
		graphFormatFile: path.join(graphDir, "format.json"),
	} as const;
}

const DEFAULT_PATHS = getDataPaths();
export const DATA_ROOT = DEFAULT_PATHS.data;
export const SESSIONS_DIR = DEFAULT_PATHS.sessions;
export const GRAPH_DIR = DEFAULT_PATHS.graph;
export const LEDGER_FILES = DEFAULT_PATHS.ledgerFiles;
export const SOURCES_FILE = DEFAULT_PATHS.sourcesFile;
export const SOURCE_ORGANIZATION_FILE = DEFAULT_PATHS.sourceOrganizationFile;
export const POSITIONS_FILE = DEFAULT_PATHS.positionsFile;
export const GRAPH_FORMAT_FILE = DEFAULT_PATHS.graphFormatFile;
