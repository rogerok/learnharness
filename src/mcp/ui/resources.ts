import * as fs from "node:fs";
import * as path from "node:path";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ROOT } from "../../config.ts";
import { UI_URIS } from "./uris.ts";

function loadUiHtml(filename: string, fallbackTitle: string): string {
	const candidate = path.join(ROOT, "dist", "ui", filename);
	try {
		return fs.readFileSync(candidate, "utf-8");
	} catch {
		return `<!doctype html><html><body><div id="root">${fallbackTitle} (run npm run build to compile UI assets)</div></body></html>`;
	}
}

export function registerUiResources(server: McpServer): void {
	const specs = [
		{
			name: "LearnHarness Question Card",
			uri: UI_URIS.questionCard,
			file: "question-card.html",
			description: "Interactive question card with think-out-loud, confidence, and reveal gate.",
		},
		{
			name: "LearnHarness Problem Card",
			uri: UI_URIS.problemCard,
			file: "problem-card.html",
			description: "Interactive practice problem workspace with thinking trace and solution reveal.",
		},
		{
			name: "LearnHarness Lesson Plan",
			uri: UI_URIS.planPanel,
			file: "plan-panel.html",
			description: "Live DAG lesson plan showing visited, current, and upcoming nodes.",
		},
		{
			name: "LearnHarness Knowledge Graph",
			uri: UI_URIS.graphExplorer,
			file: "graph-explorer.html",
			description: "Interactive knowledge graph explorer for propositions, chains, and sources.",
		},
		{
			name: "LearnHarness Interactive Sandbox",
			uri: UI_URIS.sandboxCard,
			file: "sandbox-card.html",
			description: "Zero-dependency Predict -> Simulate interactive sandbox (stepper, parametric plot/sliders, contrast compare).",
		},
	];

	for (const spec of specs) {
		server.registerResource(
			spec.name,
			spec.uri,
			{ description: spec.description, mimeType: RESOURCE_MIME_TYPE },
			async () => ({
				contents: [
					{
						uri: spec.uri,
						mimeType: RESOURCE_MIME_TYPE,
						text: loadUiHtml(spec.file, spec.name),
						_meta: { ui: { csp: {} } },
					},
				],
			}),
		);
	}
}
