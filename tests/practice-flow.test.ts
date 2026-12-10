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

test("practice flow hides modelSolution until conclude and validates targets", async () => {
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

		// Cannot pose second problem while one is active
		const secondPose = await client.callTool({
			name: "problem",
			arguments: {
				sessionId,
				statement: "Another problem",
				mode: "recall",
				modelSolution: "sol",
			},
		});
		assert.equal(secondPose.isError, true);

		// Record attempt
		const attemptRes = await client.callTool({
			name: "submit_attempt",
			arguments: {
				sessionId,
				thinking: "Outer derivative is cos, inner is 2x.",
				claimedAnswer: "2x cos(x^2)",
			},
		});
		assert.notEqual(attemptRes.isError, true);
		assert.equal((attemptRes.structuredContent as { attempts: unknown[] }).attempts.length, 1);

		// Conclude reveals modelSolution verbatim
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
		assert.equal((concludeRes.structuredContent as { modelSolution: string }).modelSolution, "SECRET_SOLUTION_123");
	} finally {
		await client.close();
		await server.close();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
