import fs from "node:fs";
import path from "node:path";
import { getDataPaths } from "../config.ts";
import { CURRENT_GRAPH_FORMAT_VERSION } from "../core/contracts/graph.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

function stampedVersion(formatFile: string): number | null {
	let raw: string;
	try {
		raw = fs.readFileSync(formatFile, "utf-8");
	} catch {
		return null;
	}
	try {
		const parsed = JSON.parse(raw) as { version?: unknown };
		return typeof parsed.version === "number" && Number.isInteger(parsed.version) ? parsed.version : null;
	} catch {
		return null;
	}
}

export function createGraphFormat(dataRoot?: string) {
	const formatFile = getDataPaths(dataRoot).graphFormatFile;
	return {
		assertGraphFormat(): void {
			const v = stampedVersion(formatFile);
			if (v !== null && v > CURRENT_GRAPH_FORMAT_VERSION) {
				throw new Error(
					`Graph data is stamped with format version ${v}, but this build understands only ${CURRENT_GRAPH_FORMAT_VERSION}. ` +
						"Upgrade the plugin before touching the knowledge map.",
				);
			}
		},
		ensureGraphFormat(): void {
			if (stampedVersion(formatFile) !== null) return;
			fs.mkdirSync(path.dirname(formatFile), { recursive: true });
			writeFileAtomicSync(
				formatFile,
				JSON.stringify({ version: CURRENT_GRAPH_FORMAT_VERSION }, null, "\t") + "\n",
				{ allowInPlaceFallback: true },
			);
		},
	};
}

export function assertGraphFormat(): void {
	createGraphFormat().assertGraphFormat();
}

export function ensureGraphFormat(): void {
	createGraphFormat().ensureGraphFormat();
}
