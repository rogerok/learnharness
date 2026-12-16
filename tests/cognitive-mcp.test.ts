import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { getGraph, mergeFindings } from "../src/core/graph.ts";
import { createServerContext } from "../src/mcp/context.ts";
import { createLearnHarnessMcpServer } from "../src/mcp/server.ts";

test("MCP cognitive engine integrates with practice conclude, teaching submit_answer, graph_view, and node deletion", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-cognitive-mcp-"));
	const ctx = createServerContext(dir);
	const { server } = createLearnHarnessMcpServer(ctx);
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "cognitive-mcp-test", version: "1.0.0" });
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

	try {
		// Seed a 2-node reasoning chain: Base -> Derived
		const seedSession = ctx.sessionStore.createSession({ kind: "teaching", title: "Type Systems" });
		mergeFindings(
			seedSession.id,
			{
				propositions: [
					{ id: "p1", name: "Unboxed wrapper", statement: "An unboxed type has zero runtime wrapper overhead.", aliases: [] },
					{ id: "p2", name: "Implicit Into", statement: "@implicit inserts a call to into at compile time; conversion runs at runtime.", aliases: [] },
				],
				chains: [{ premises: ["p1"], conclusion: "p2" }],
			},
			{ links: [] },
			{ chatStore: ctx.sessionStore, graphStore: ctx.graphStore },
			{ foldedAt: "2026-12-01T00:00:00.000Z" },
		);

		const nodes = getGraph(ctx.graphStore).nodes;
		const baseId = nodes.find((n) => n.name === "Unboxed wrapper")!.id;
		const derivedId = nodes.find((n) => n.name === "Implicit Into")!.id;

		// 1. Teaching probe linked to graphNodeIds: high-confidence miss triggers calibration alert & BKT drop
		const probeRes = await client.callTool({
			name: "probe",
			arguments: {
				sessionId: seedSession.id,
				question: "When does @implicit compute 60 * n for a runtime variable?",
				options: [
					{ label: "At runtime", value: "rt" },
					{ label: "At compile time", value: "ct" },
				],
				explanation: "The compiler inserts the call; evaluation runs at runtime.",
				correctAnswer: "rt",
				graphNodeIds: [derivedId],
			},
		});
		assert.notEqual(probeRes.isError, true);

		const ansRes = await client.callTool({
			name: "submit_answer",
			arguments: {
				sessionId: seedSession.id,
				values: ["ct"],
				confidence: 90,
			},
		});
		assert.notEqual(ansRes.isError, true);
		const ansSc = ansRes.structuredContent as {
			calibrationSignal?: { kind: string };
			cognitiveDeltas?: Array<{ nodeId: string; masteryBefore: number; masteryAfter: number }>;
		};
		assert.equal(ansSc.calibrationSignal?.kind, "hypercorrection");
		assert.equal(ansSc.cognitiveDeltas?.length, 1);
		assert.ok(ansSc.cognitiveDeltas![0]!.masteryAfter < ansSc.cognitiveDeltas![0]!.masteryBefore);

		// 2. Practice session: conclude records BKT/FSRS + FIRe credit + inline misconception
		const pracStart = await client.callTool({
			name: "session_start",
			arguments: { kind: "practice", title: "Type Systems Practice", selectedNodeIds: [baseId, derivedId] },
		});
		const pracId = (pracStart.structuredContent as { sessionId: string }).sessionId;

		// First solve base node cleanly
		await client.callTool({
			name: "problem",
			arguments: {
				sessionId: pracId,
				statement: "What is the runtime representation of `unboxed type Seconds = Seconds Int`?",
				mode: "recall",
				target: [baseId],
				modelSolution: "A bare Int with no heap wrapper.",
			},
		});
		await client.callTool({
			name: "submit_attempt",
			arguments: { sessionId: pracId, thinking: "Just a raw Int at runtime.", claimedAnswer: "Bare Int", confidence: 90 },
		});
		const concBase = await client.callTool({
			name: "conclude",
			arguments: {
				sessionId: pracId,
				outcome: "solved",
				verdict: "Exact zero-cost explanation.",
				rung: null,
				missClass: null,
				retest: false,
			},
		});
		assert.notEqual(concBase.isError, true);
		const concBaseSc = concBase.structuredContent as {
			confidence?: number;
			cognitiveDeltas?: Array<{ nodeId: string; rating: number; masteryAfter: number }>;
		};
		assert.equal(concBaseSc.confidence, 90);
		assert.equal(concBaseSc.cognitiveDeltas?.[0]?.rating, 4);

		// Fail derived node with inline misconception
		await client.callTool({
			name: "problem",
			arguments: {
				sessionId: pracId,
				statement: "Trace what `let wait : Seconds = userMinutes` compiles to.",
				mode: "discrimination",
				target: [derivedId],
				modelSolution: "The compiler inserts `into userMinutes`, computing `60 * userMinutes` at runtime.",
			},
		});
		await client.callTool({
			name: "submit_attempt",
			arguments: { sessionId: pracId, thinking: "Evaluated at compile time", claimedAnswer: "Compile time", confidence: 90 },
		});
		const concMiss = await client.callTool({
			name: "conclude",
			arguments: {
				sessionId: pracId,
				outcome: "surrendered",
				verdict: "Confused compile-time insertion with compile-time evaluation.",
				rung: "R3",
				missClass: "structural",
				retest: true,
				misconception: {
					wrongBelief: "Assumed @implicit evaluates conversions at compile time",
					correction: "@implicit inserts the into() call at compile time, while evaluation happens at runtime",
				},
			},
		});
		assert.notEqual(concMiss.isError, true);
		const mcId = (concMiss.structuredContent as { misconception?: { id: string } }).misconception?.id;
		assert.ok(mcId && mcId.startsWith("mc_"));

		// 3. cognitive_due ranks the node with active misconception #1
		const dueRes = await client.callTool({ name: "cognitive_due", arguments: { limit: 5 } });
		assert.notEqual(dueRes.isError, true);
		const dueSc = dueRes.structuredContent as {
			recommendations: Array<{ nodeId: string; status: string; activeMisconceptions: unknown[]; recentSurfaces: string[] }>;
			summary: { activeMisconceptionsCount: number };
		};
		assert.equal(dueSc.summary.activeMisconceptionsCount, 1);
		assert.equal(dueSc.recommendations[0]?.nodeId, derivedId);
		assert.equal(dueSc.recommendations[0]?.status, "misconception");
		assert.ok(dueSc.recommendations[0]!.recentSurfaces.length >= 1);

		// 4. Solve derived node cleanly via cognitive_record_evidence -> FIRe credits baseId!
		const baseBefore = await client.callTool({ name: "cognitive_node_state", arguments: { nodeIds: [baseId] } });
		const baseImpBefore = (
			baseBefore.structuredContent as { nodes: Array<{ state: { fsrs: { implicitReviews: number } } }> }
		).nodes[0]!.state.fsrs.implicitReviews;

		const recEv = await client.callTool({
			name: "cognitive_record_evidence",
			arguments: {
				nodeIds: [derivedId],
				outcome: "correct",
				source: "explain",
				confidence: 90,
				surfaceSummary: "Explain @implicit on dynamic input",
			},
		});
		assert.notEqual(recEv.isError, true);
		const recSc = recEv.structuredContent as {
			deltas: Array<{ fireCredits: Array<{ nodeId: string; credit: number }> }>;
		};
		assert.equal(recSc.deltas[0]!.fireCredits[0]?.nodeId, baseId);

		const baseAfter = await client.callTool({ name: "cognitive_node_state", arguments: { nodeIds: [baseId] } });
		const baseImpAfter = (
			baseAfter.structuredContent as { nodes: Array<{ state: { fsrs: { implicitReviews: number } } }> }
		).nodes[0]!.state.fsrs.implicitReviews;
		assert.equal(baseImpAfter, baseImpBefore + 1);

		// 5. Resolve misconception and verify calibration report
		const resolveMc = await client.callTool({
			name: "cognitive_record_misconception",
			arguments: { action: "resolve", misconceptionId: mcId },
		});
		assert.notEqual(resolveMc.isError, true);
		assert.equal((resolveMc.structuredContent as { misconception: { status: string } }).misconception.status, "repaired");

		const calRes = await client.callTool({ name: "cognitive_calibration", arguments: { includeRepaired: true } });
		assert.notEqual(calRes.isError, true);
		const calSc = calRes.structuredContent as {
			calibration: { sampleSize: number; hypercorrectionCount: number; brierScore: number | null };
			misconceptions: Array<{ id: string; status: string }>;
		};
		assert.ok(calSc.calibration.sampleSize >= 3);
		assert.ok(calSc.calibration.hypercorrectionCount >= 2);
		assert.ok(calSc.calibration.brierScore !== null);
		assert.equal(calSc.misconceptions[0]?.status, "repaired");

		// 6. graph_view exposes cognitive overlays and survives deleting a node with recorded evidence
		const viewRes = await client.callTool({ name: "graph_view", arguments: {} });
		assert.notEqual(viewRes.isError, true);
		const viewSc = viewRes.structuredContent as {
			cognitive: Record<string, { mastery: number; status: string }>;
			cognitiveSummary: { totalNodes: number };
		};
		assert.equal(viewSc.cognitiveSummary.totalNodes, 2);
		assert.ok(viewSc.cognitive[baseId] && viewSc.cognitive[derivedId]);

		const delRes = await client.callTool({ name: "graph_delete_node", arguments: { nodeId: derivedId } });
		assert.notEqual(delRes.isError, true);

		const viewAfterDel = await client.callTool({ name: "graph_view", arguments: {} });
		assert.notEqual(viewAfterDel.isError, true);
		assert.equal((viewAfterDel.structuredContent as { cognitiveSummary: { totalNodes: number } }).cognitiveSummary.totalNodes, 1);
	} finally {
		await client.close();
		await server.close();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
