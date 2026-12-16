import { resolveDataDir } from "../config.ts";
import type { CognitiveStore, GraphStore, SandboxStore, SourceOrganizationStore } from "../core/ports.ts";
import { createCognitiveStore } from "../store/cognitive.ts";
import { createGraphStore } from "../store/graph.ts";
import { createSandboxStore } from "../store/sandboxes.ts";
import { createSessionStore, type SessionStore } from "../store/sessions.ts";
import { createSourceOrganizationStore } from "../store/source-organization.ts";

export interface McpServerContext {
	dataRoot: string;
	sessionStore: SessionStore;
	graphStore: GraphStore;
	sourceOrganizationStore: SourceOrganizationStore;
	cognitiveStore: CognitiveStore;
	sandboxStore: SandboxStore;
}

export function createServerContext(dataRoot: string = resolveDataDir()): McpServerContext {
	return {
		dataRoot,
		sessionStore: createSessionStore(dataRoot),
		graphStore: createGraphStore(dataRoot),
		sourceOrganizationStore: createSourceOrganizationStore(dataRoot),
		cognitiveStore: createCognitiveStore(dataRoot),
		sandboxStore: createSandboxStore(dataRoot),
	};
}
