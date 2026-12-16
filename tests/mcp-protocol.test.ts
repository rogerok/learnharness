import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const BUNDLE = path.join(ROOT, "dist", "mcp-server.mjs");

test("built MCP server runs over stdio, exposes MCP Apps resources/meta, and runs end-to-end", async () => {
	assert.equal(fs.existsSync(BUNDLE), true, "dist/mcp-server.mjs must exist (run npm run build)");
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-mcp-stdio-"));

	const transport = new StdioClientTransport({
		command: "node",
		args: [BUNDLE],
		env: { ...process.env, LH_DATA_DIR: dataDir },
	});
	const client = new Client({ name: "stdio-e2e-test", version: "1.0.0" });
	await client.connect(transport);

	try {
		const tools = await client.listTools();
		const toolMap = new Map(tools.tools.map((t) => [t.name, t]));
		for (const required of [
			"session_start",
			"session_status",
			"session_get_item",
			"session_list",
			"probe",
			"recall",
			"ask_user_question",
			"probe_done",
			"plan_init",
			"quiz",
			"explain",
			"submit_answer",
			"problem",
			"submit_attempt",
			"conclude",
			"graph_list_sessions",
			"graph_list_propositions",
			"graph_session_digest",
			"graph_find_candidates",
			"graph_merge_findings",
			"graph_view",
			"graph_save_positions",
			"graph_organize_sources",
			"graph_delete_source",
			"graph_delete_node",
			"notes_prepare_import",
			"notes_get_chunk",
			"notes_read_pdf_pages",
			"notes_list_sources",
			"cognitive_due",
			"cognitive_node_state",
			"cognitive_record_evidence",
			"cognitive_record_misconception",
			"cognitive_calibration",
			"simulate",
			"sandbox_submit_prediction",
			"sandbox_get_item",
		]) {
			assert.ok(toolMap.has(required), `Missing tool: ${required}`);
		}

		// Verify Antigravity MCP Apps metadata on aux_pane and global tools
		const planMeta = toolMap.get("plan_init")?._meta as Record<string, unknown>;
		assert.equal(planMeta["ui/resourceUri"], "ui://learnharness/plan-panel.html");
		const graphMeta = toolMap.get("graph_view")?._meta as Record<string, unknown>;
		assert.equal(graphMeta["ui/resourceUri"], "ui://learnharness/graph-explorer.html");
		assert.ok(graphMeta["com.google.antigravity/ui"]);

		// Verify all 5 ui:// HTML resources load cleanly, embed offline KaTeX woff2 fonts, and stay under 10 MiB
		const resources = await client.listResources();
		assert.equal(resources.resources.length, 5);
		for (const r of resources.resources) {
			assert.equal(r.mimeType, "text/html;profile=mcp-app");
			const read = await client.readResource({ uri: r.uri });
			const first = read.contents[0] as { text?: string; mimeType?: string };
			assert.equal(first.mimeType, "text/html;profile=mcp-app");
			assert.ok(first.text?.includes("<!doctype html>"));
			assert.ok(first.text?.includes("<script>"));
			assert.ok(first.text?.includes('id="katex-css"'));
			assert.ok(first.text?.includes("data:font/woff2;base64,"));
			assert.ok(Buffer.byteLength(first.text ?? "", "utf-8") < 10 * 1024 * 1024);
		}

		// End-to-end graph merge & view over stdio
		const ses = await client.callTool({
			name: "session_start",
			arguments: { kind: "teaching", title: "Stdio Session" },
		});
		const sessionId = (ses.structuredContent as { sessionId: string }).sessionId;

		const merge = await client.callTool({
			name: "graph_merge_findings",
			arguments: {
				sourceId: sessionId,
				findings: {
					propositions: [
						{ id: "p1", name: "Base", statement: "Base proposition", aliases: [] },
						{ id: "p2", name: "Derived", statement: "Derived proposition", aliases: [] },
					],
					chains: [{ premises: ["p1"], conclusion: "p2" }],
				},
				verdicts: { links: [] },
			},
		});
		assert.notEqual(merge.isError, true);

		const view = await client.callTool({
			name: "graph_view",
			arguments: {},
		});
		assert.notEqual(view.isError, true);
		const snap = (view.structuredContent as { snapshot: { propositions: unknown[] } }).snapshot;
		assert.equal(snap.propositions.length, 2);
	} finally {
		await client.close();
		fs.rmSync(dataDir, { recursive: true, force: true });
	}
});
