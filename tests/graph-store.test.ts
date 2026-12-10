import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { getGraph, graphSessionIndex, graphSessionPropositions, graphSnapshot, mergeFindings } from "../src/core/graph.ts";
import { deleteChatTraces, deleteNodeTraces } from "../src/core/graph-deletion.ts";
import { settleGraphLayout } from "../src/core/layout-settle.ts";
import { createPropositionCandidateSearch, propositionCandidateBatch } from "../src/core/proposition-candidates.ts";
import { createServerContext } from "../src/mcp/context.ts";
import { createLearnHarnessMcpServer } from "../src/mcp/server.ts";
import { createGraphStore } from "../src/store/graph.ts";
import { createSessionStore } from "../src/store/sessions.ts";

function makeTempEnv() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-graph-test-"));
	return {
		dir,
		graphStore: createGraphStore(dir),
		sessionStore: createSessionStore(dir),
		cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
	};
}

test("graph store merges findings, derives snapshot, settles layout, and deletes cleanly", () => {
	const env = makeTempEnv();
	try {
		const session = env.sessionStore.createSession({ kind: "teaching", title: "Derivatives" });
		const deps = { chatStore: env.sessionStore, graphStore: env.graphStore };

		const stats1 = mergeFindings(
			session.id,
			{
				propositions: [
					{
						id: "p1",
						name: "Secant slope",
						statement: "The secant slope between x and x+h equals (f(x+h)-f(x))/h.",
						aliases: ["difference quotient"],
					},
					{
						id: "p2",
						name: "Derivative limit",
						statement: "The derivative f'(x) is the limit of the secant slope as h approaches 0.",
						aliases: ["instantaneous rate of change"],
					},
				],
				chains: [{ premises: ["p1"], conclusion: "p2" }],
			},
			{ links: [] },
			deps,
			{ foldedAt: new Date().toISOString() },
		);

		assert.equal(stats1.nodes, 2);
		assert.equal(stats1.chains, 1);

		settleGraphLayout(env.graphStore);
		const snap = graphSnapshot(deps);
		assert.equal(snap.propositions.length, 2);
		assert.equal(snap.chains.length, 1);
		assert.equal(snap.edges.length, 1);
		assert.ok(snap.positions && Object.keys(snap.positions).length === 2);

		const sessions = graphSessionIndex(deps);
		assert.equal(sessions.length, 1);
		assert.equal(sessions[0]!.id, session.id);

		const props = graphSessionPropositions(deps, session.id);
		assert.equal(props.length, 2);

		// Lexical candidate search finds the existing proposition
		const graph = getGraph(env.graphStore);
		const search = createPropositionCandidateSearch(graph.nodes);
		const batch = propositionCandidateBatch(
			search,
			[{ id: "q1", name: "Derivative", statement: "Limit of secant slope as h approaches 0", aliases: [] }],
			[{ id: "q1" }],
		);
		assert.equal(batch.matches[0]!.candidateIds.length > 0, true);
		const derivativeNode = graph.nodes.find((n) => n.name === "Derivative limit")!;
		assert.ok(batch.matches[0]!.candidateIds.includes(derivativeNode.id));

		// Single-node deletion cascades to chains referencing it
		const delNode = deleteNodeTraces(env.graphStore, derivativeNode.id);
		assert.ok(delNode && delNode.chainsRemoved === 1);
		assert.equal(getGraph(env.graphStore).nodes.length, 1);

		// Session deletion with delete-nodes cleans remaining traces
		const delSes = deleteChatTraces(env.graphStore, session.id, "delete-nodes");
		assert.equal(delSes.nodesRemoved, 1);
		assert.equal(getGraph(env.graphStore).nodes.length, 0);
	} finally {
		env.cleanup();
	}
});

test("MCP graph_save_positions and graph_organize_sources manage positions and source folders", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-graph-org-"));
	const ctx = createServerContext(dir);
	const { server } = createLearnHarnessMcpServer(ctx);
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "graph-org-test", version: "1.0.0" });
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

	try {
		const ses = await client.callTool({
			name: "session_start",
			arguments: { kind: "teaching", title: "Linear Algebra" },
		});
		const sesId = (ses.structuredContent as { sessionId: string }).sessionId;

		await client.callTool({
			name: "graph_merge_findings",
			arguments: {
				sourceId: sesId,
				findings: {
					propositions: [{ id: "p1", name: "Basis", statement: "A basis is linearly independent and spanning.", aliases: [] }],
					chains: [],
				},
				verdicts: { links: [] },
			},
		});

		const nodes = getGraph(ctx.graphStore).nodes;
		const nodeId = nodes[0]!.id;

		// Save custom dragged position
		const savePos = await client.callTool({
			name: "graph_save_positions",
			arguments: { positions: { [nodeId]: { x: 123.5, y: -45.5 } } },
		});
		assert.notEqual(savePos.isError, true);
		assert.deepEqual(ctx.graphStore.readPositions()[nodeId], { x: 123.5, y: -45.5 });

		// Create folder -> rename folder -> move source into folder -> rename source -> move out -> delete folder
		const createFld = await client.callTool({
			name: "graph_organize_sources",
			arguments: { action: "create-folder", name: "Math", parentId: null },
		});
		assert.notEqual(createFld.isError, true);
		const fldId = (
			createFld.structuredContent as {
				sourceDirectory: { organization: { folders: Array<{ id: string; name: string }> } };
			}
		).sourceDirectory.organization.folders[0]!.id;

		const renameFld = await client.callTool({
			name: "graph_organize_sources",
			arguments: { action: "rename-folder", id: fldId, name: "Algebra" },
		});
		assert.notEqual(renameFld.isError, true);

		const moveSrc = await client.callTool({
			name: "graph_organize_sources",
			arguments: { action: "move", kind: "source", id: sesId, parentId: fldId },
		});
		assert.notEqual(moveSrc.isError, true);

		const renameSrc = await client.callTool({
			name: "graph_organize_sources",
			arguments: { action: "rename-source", id: sesId, name: "LA Foundations" },
		});
		assert.notEqual(renameSrc.isError, true);

		const viewRes = await client.callTool({ name: "graph_view", arguments: {} });
		const viewSc = viewRes.structuredContent as {
			sourceDirectory: {
				organization: {
					folders: Array<{ id: string; name: string }>;
					placements: Record<string, { folderId: string | null; name?: string }>;
				};
			};
		};
		assert.equal(viewSc.sourceDirectory.organization.folders[0]?.name, "Algebra");
		assert.equal(viewSc.sourceDirectory.organization.placements[sesId]?.folderId, fldId);
		assert.equal(viewSc.sourceDirectory.organization.placements[sesId]?.name, "LA Foundations");

		// Move source back to root, then delete empty folder
		await client.callTool({
			name: "graph_organize_sources",
			arguments: { action: "move", kind: "source", id: sesId, parentId: null },
		});
		const delFld = await client.callTool({
			name: "graph_organize_sources",
			arguments: { action: "delete-folder", id: fldId },
		});
		assert.notEqual(delFld.isError, true);
		assert.equal(ctx.sourceOrganizationStore.read().folders.length, 0);
	} finally {
		await client.close();
		await server.close();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
