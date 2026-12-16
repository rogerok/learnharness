import * as fs from "node:fs";
import * as path from "node:path";
import { getDataPaths } from "../config.ts";
import type { SandboxRecord } from "../core/contracts/sandbox.ts";
import type { SandboxStore } from "../core/ports.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

function isSafeId(id: string): boolean {
	return /^[a-zA-Z0-9_-]+$/.test(id);
}

export function createSandboxStore(dataRoot?: string): SandboxStore {
	const dir = getDataPaths(dataRoot).sandboxes;

	function fileFor(id: string): string {
		if (!isSafeId(id)) throw new Error(`Invalid sandbox id "${id}"`);
		return path.join(dir, `${id}.json`);
	}

	return {
		saveSandbox(record: SandboxRecord): SandboxRecord {
			fs.mkdirSync(dir, { recursive: true });
			writeFileAtomicSync(fileFor(record.id), JSON.stringify(record, null, "\t") + "\n");
			return record;
		},
		getSandbox(id: string): SandboxRecord | null {
			if (!isSafeId(id)) return null;
			let raw: string;
			try {
				raw = fs.readFileSync(fileFor(id), "utf-8");
			} catch {
				return null;
			}
			try {
				const parsed = JSON.parse(raw) as SandboxRecord;
				if (!parsed || typeof parsed.id !== "string" || !parsed.spec) return null;
				return parsed;
			} catch {
				return null;
			}
		},
	};
}

export const sandboxStore: SandboxStore = createSandboxStore();
