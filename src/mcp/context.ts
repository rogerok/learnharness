import { resolveDataDir } from "../config.ts";
import type { GraphStore, SourceOrganizationStore } from "../core/ports.ts";
import { createGraphStore } from "../store/graph.ts";
import { createSessionStore, type SessionStore } from "../store/sessions.ts";
import { createSourceOrganizationStore } from "../store/source-organization.ts";

export interface McpServerContext {
	dataRoot: string;
	sessionStore: SessionStore;
	graphStore: GraphStore;
	sourceOrganizationStore: SourceOrganizationStore;
}

export function createServerContext(dataRoot: string = resolveDataDir()): McpServerContext {
	return {
		dataRoot,
		sessionStore: createSessionStore(dataRoot),
		graphStore: createGraphStore(dataRoot),
		sourceOrganizationStore: createSourceOrganizationStore(dataRoot),
	};
}
