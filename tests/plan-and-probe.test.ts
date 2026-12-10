import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { parseMermaidPlan } from "../src/core/mermaid-plan.ts";
import { createTree } from "../src/core/plan-tree.ts";
import { derivePlanStatusesFromNodeIds } from "../src/core/contracts/plan.ts";
import { createServerContext } from "../src/mcp/context.ts";
import { createLearnHarnessMcpServer } from "../src/mcp/server.ts";

async function withInMemoryClient(fn: (client: Client) => Promise<void>) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-teach-test-"));
	const ctx = createServerContext(dir);
	const { server } = createLearnHarnessMcpServer(ctx);
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "test-client", version: "1.0.0" });
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
	try {
		await fn(client);
	} finally {
		await client.close();
		await server.close();
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

test("mermaid plan parser and status derivation", () => {
	const parsed = parseMermaidPlan(`
graph TD
  root_truth[Every value is bits] --> encoding[Two's complement] --> overflow[Signed overflow]
`);
	assert.equal(parsed.ok, true);
	const tree = createTree(parsed.plan!.nodes, parsed.plan!.edges);
	assert.equal(tree.nodes.length, 3);
	assert.equal(tree.edges.length, 2);

	const status1 = derivePlanStatusesFromNodeIds(tree, ["root_truth"]);
	assert.equal(status1.current, "root_truth");
	assert.equal(status1.visited.size, 0);

	const status2 = derivePlanStatusesFromNodeIds(tree, ["root_truth", "encoding"]);
	assert.equal(status2.current, "encoding");
	assert.equal(status2.visited.has("root_truth"), true);
});

test("teaching phase gates, no-leak invariants, and grading", async () => {
	await withInMemoryClient(async (client) => {
		const startRes = await client.callTool({
			name: "session_start",
			arguments: { kind: "teaching", title: "Chain Rule", goal: "Understand chain rule" },
		});
		const sessionId = (startRes.structuredContent as { sessionId: string }).sessionId;

		// Cannot call plan_init before probe_done
		const earlyPlan = await client.callTool({
			name: "plan_init",
			arguments: { sessionId, mermaid: "graph TD\n  a[A] --> b[B]" },
		});
		assert.equal(earlyPlan.isError, true);

		// Pose probe question
		const probeRes = await client.callTool({
			name: "probe",
			arguments: {
				sessionId,
				question: "What does $f'(x)$ measure?",
				options: [
					{ label: "Instantaneous rate of change", value: "rate" },
					{ label: "Total area under the curve", value: "area" },
				],
				explanation: "The derivative is the instantaneous rate of change.",
				correctAnswer: "rate",
			},
		});
		assert.notEqual(probeRes.isError, true);
		const probeSc = probeRes.structuredContent as Record<string, unknown>;
		// Must NEVER leak explanation or correct indices before submission
		assert.equal(probeSc.explanation, undefined);
		assert.equal(probeSc.correctIndices, undefined);
		assert.equal(probeSc.correctAnswer, undefined);
		assert.equal(JSON.stringify(probeRes.content).includes("The derivative is the instantaneous rate of change"), false);

		// Cannot conclude probe while question is pending
		const blockedDone = await client.callTool({
			name: "probe_done",
			arguments: {
				sessionId,
				assessment: { strands: [{ strand: "rates", assessment: "untested" }] },
			},
		});
		assert.equal(blockedDone.isError, true);

		// Submit answer
		const ansRes = await client.callTool({
			name: "submit_answer",
			arguments: {
				sessionId,
				values: ["rate"],
				confidence: 90,
				thinking: "Slope of tangent line",
			},
		});
		assert.equal((ansRes.structuredContent as { correct: boolean }).correct, true);
		assert.equal(
			(ansRes.structuredContent as { explanation: string }).explanation,
			"The derivative is the instantaneous rate of change.",
		);

		// Conclude probe and create plan
		const doneRes = await client.callTool({
			name: "probe_done",
			arguments: {
				sessionId,
				assessment: { strands: [{ strand: "derivative", assessment: "solid" }] },
			},
		});
		assert.notEqual(doneRes.isError, true);

		const planRes = await client.callTool({
			name: "plan_init",
			arguments: { sessionId, mermaid: "graph TD\n  rates[Rates] --> chain[Chain rule]" },
		});
		assert.notEqual(planRes.isError, true);

		// Unknown nodeId rejected
		const badQuiz = await client.callTool({
			name: "quiz",
			arguments: {
				sessionId,
				type: "predict",
				nodeId: "nonexistent",
				question: "Predict?",
				options: [
					{ label: "A", value: "a" },
					{ label: "B", value: "b" },
				],
				explanation: "Because A",
				correctAnswer: "a",
			},
		});
		assert.equal(badQuiz.isError, true);

		// Valid predict quiz on rates (needsReveal should be false for predict, true for check)
		const goodPredict = await client.callTool({
			name: "quiz",
			arguments: {
				sessionId,
				type: "predict",
				nodeId: "rates",
				question: "Predict what happens to $f(g(x))$?",
				options: [
					{ label: "Rates multiply", value: "mul" },
					{ label: "Rates add", value: "add" },
				],
				explanation: "Composed rates multiply.",
				correctAnswer: "mul",
			},
		});
		assert.equal((goodPredict.structuredContent as { needsReveal: boolean }).needsReveal, false);
	});
});
