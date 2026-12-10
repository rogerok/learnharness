import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mergeFindings } from "../src/core/graph.ts";
import { createServerContext } from "../src/mcp/context.ts";
import { createLearnHarnessMcpServer } from "../src/mcp/server.ts";

test("practice flow hides modelSolution until conclude, auto-dismisses stale problem, and hydrates via session_get_item", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-practice-test-"));
	const ctx = createServerContext(dir);
	const { server } = createLearnHarnessMcpServer(ctx);
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "practice-test-client", version: "1.0.0" });
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

	try {
		// Seed a proposition in the graph
		const seedSession = ctx.sessionStore.createSession({ kind: "teaching", title: "Seed" });
		mergeFindings(
			seedSession.id,
			{
				propositions: [
					{
						id: "p1",
						name: "Chain rule",
						statement: "(f(g(x)))' = f'(g(x)) g'(x)",
						aliases: [],
					},
				],
				chains: [],
			},
			{ links: [] },
			{ chatStore: ctx.sessionStore, graphStore: ctx.graphStore },
			{ foldedAt: new Date().toISOString() },
		);

		const startRes = await client.callTool({
			name: "session_start",
			arguments: { kind: "practice", title: "Calculus Drill" },
		});
		const sessionId = (startRes.structuredContent as { sessionId: string }).sessionId;

		// Unknown target rejected
		const badTarget = await client.callTool({
			name: "problem",
			arguments: {
				sessionId,
				statement: "Differentiate $\\sin(x^2)$.",
				mode: "recall",
				target: ["unknown_prop"],
				modelSolution: "SECRET_SOLUTION_123",
			},
		});
		assert.equal(badTarget.isError, true);

		// Valid target by name normalizes cleanly, and modelSolution is NOT leaked
		const poseRes = await client.callTool({
			name: "problem",
			arguments: {
				sessionId,
				statement: "Differentiate $\\sin(x^2)$.",
				mode: "recall",
				target: ["Chain rule"],
				modelSolution: "SECRET_SOLUTION_123",
			},
		});
		assert.notEqual(poseRes.isError, true);
		assert.equal(JSON.stringify(poseRes).includes("SECRET_SOLUTION_123"), false);
		const firstProblemId = (poseRes.structuredContent as { problemId: string }).problemId;

		// Hydrate active problem: no modelSolution leak, targetNames resolved
		const hydrateActive = await client.callTool({
			name: "session_get_item",
			arguments: { sessionId, problemId: firstProblemId },
		});
		const activeSc = hydrateActive.structuredContent as {
			status: string;
			modelSolution?: string;
			targetNames?: Array<{ id: string; name: string }>;
		};
		assert.equal(activeSc.status, "active");
		assert.equal(activeSc.modelSolution, undefined);
		assert.equal(activeSc.targetNames?.[0]?.name, "Chain rule");

		// Posing second problem while first is active auto-dismisses the first
		const secondPose = await client.callTool({
			name: "problem",
			arguments: {
				sessionId,
				statement: "Differentiate $\\cos(3x)$.",
				mode: "recall",
				target: ["Chain rule"],
				modelSolution: "SECRET_SOLUTION_456",
			},
		});
		assert.notEqual(secondPose.isError, true);
		const secondProblemId = (secondPose.structuredContent as { problemId: string }).problemId;

		const hydrateFirst = await client.callTool({
			name: "session_get_item",
			arguments: { sessionId, problemId: firstProblemId },
		});
		assert.equal((hydrateFirst.structuredContent as { outcome: string }).outcome, "dismissed");

		// Record attempt on second problem
		const attemptRes = await client.callTool({
			name: "submit_attempt",
			arguments: {
				sessionId,
				thinking: "Outer derivative is -sin(3x), inner is 3.",
				claimedAnswer: "-3 sin(3x)",
			},
		});
		assert.notEqual(attemptRes.isError, true);
		assert.equal((attemptRes.structuredContent as { attempts: unknown[] }).attempts.length, 1);

		// Conclude reveals modelSolution verbatim and preserves attempts
		const concludeRes = await client.callTool({
			name: "conclude",
			arguments: {
				sessionId,
				outcome: "solved",
				verdict: "Correct outer and inner derivatives.",
				rung: null,
				missClass: null,
				retest: false,
			},
		});
		assert.notEqual(concludeRes.isError, true);
		assert.equal((concludeRes.structuredContent as { modelSolution: string }).modelSolution, "SECRET_SOLUTION_456");

		// Hydrate concluded problem via session_get_item
		const hydrateConcluded = await client.callTool({
			name: "session_get_item",
			arguments: { sessionId, problemId: secondProblemId },
		});
		const concSc = hydrateConcluded.structuredContent as {
			status: string;
			modelSolution: string;
			attempts: unknown[];
			targetNames: Array<{ id: string; name: string }>;
		};
		assert.equal(concSc.status, "concluded");
		assert.equal(concSc.modelSolution, "SECRET_SOLUTION_456");
		assert.equal(concSc.attempts.length, 1);
		assert.equal(concSc.targetNames[0]?.name, "Chain rule");
	} finally {
		await client.close();
		await server.close();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
