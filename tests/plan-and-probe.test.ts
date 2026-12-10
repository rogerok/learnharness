import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { derivePlanStatusesFromNodeIds } from "../src/core/contracts/plan.ts";
import { parseMermaidPlan } from "../src/core/mermaid-plan.ts";
import { createTree } from "../src/core/plan-tree.ts";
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

test("teaching phase gates, no-leak invariants, auto-dismiss, ask_user_question, hydration, and coverage", async () => {
	await withInMemoryClient(async (client) => {
		// Verify submit_answer and submit_attempt do NOT register a UI resourceUri
		const tools = await client.listTools();
		const toolMap = new Map(tools.tools.map((t) => [t.name, t]));
		const submitAnsMeta = (toolMap.get("submit_answer")?._meta ?? {}) as Record<string, unknown>;
		assert.equal(submitAnsMeta["ui/resourceUri"], undefined);
		const submitAttMeta = (toolMap.get("submit_attempt")?._meta ?? {}) as Record<string, unknown>;
		assert.equal(submitAttMeta["ui/resourceUri"], undefined);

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

		// Ungraded ask_user_question works in probing (single-select + Other)
		const ask1 = await client.callTool({
			name: "ask_user_question",
			arguments: {
				sessionId,
				question: "Which focus do you prefer?",
				options: [
					{ label: "Geometric intuition", value: "geo", description: "Slopes and tangent lines" },
					{ label: "Formal proofs", value: "formal" },
				],
			},
		});
		assert.notEqual(ask1.isError, true);
		const ask1Sc = ask1.structuredContent as { questionId: string; kind: string; needsReveal: boolean };
		assert.equal(ask1Sc.kind, "ask");
		assert.equal(ask1Sc.needsReveal, false);

		const ask1Ans = await client.callTool({
			name: "submit_answer",
			arguments: { sessionId, questionId: ask1Sc.questionId, other: "Both with physics examples" },
		});
		assert.notEqual(ask1Ans.isError, true);
		assert.equal((ask1Ans.structuredContent as { answer: { other: string } }).answer.other, "Both with physics examples");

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
		const probeQId = probeSc.questionId as string;
		// Must NEVER leak explanation or correct indices before submission
		assert.equal(probeSc.explanation, undefined);
		assert.equal(probeSc.correctIndices, undefined);
		assert.equal(probeSc.correctAnswer, undefined);
		assert.equal(JSON.stringify(probeRes.content).includes("The derivative is the instantaneous rate of change"), false);

		// Hydrating pending question via session_get_item does NOT leak explanation
		const hydratePending = await client.callTool({
			name: "session_get_item",
			arguments: { sessionId, questionId: probeQId },
		});
		assert.notEqual(hydratePending.isError, true);
		const hpSc = hydratePending.structuredContent as Record<string, unknown>;
		assert.equal(hpSc.status, "pending");
		assert.equal(hpSc.explanation, undefined);

		// Posing another probe auto-dismisses the first instead of blocking with error
		const probe2Res = await client.callTool({
			name: "probe",
			arguments: {
				sessionId,
				question: "What is the derivative of $x^2$?",
				options: [
					{ label: "$2x$", value: "2x" },
					{ label: "$x$", value: "x" },
				],
				explanation: "Power rule gives $2x$.",
				correctAnswer: "2x",
			},
		});
		assert.notEqual(probe2Res.isError, true);
		const probe2Id = (probe2Res.structuredContent as { questionId: string }).questionId;

		// First probe is now recorded as dismissed when hydrated
		const hydrateDismissed = await client.callTool({
			name: "session_get_item",
			arguments: { sessionId, questionId: probeQId },
		});
		assert.equal((hydrateDismissed.structuredContent as { status: string }).status, "answered");
		assert.equal((hydrateDismissed.structuredContent as { answer: { dismissed: boolean } }).answer.dismissed, true);

		// Calling probe_done while probe2 is still pending auto-dismisses probe2 cleanly
		const doneRes = await client.callTool({
			name: "probe_done",
			arguments: {
				sessionId,
				assessment: { strands: [{ strand: "derivative", assessment: "solid" }] },
			},
		});
		assert.notEqual(doneRes.isError, true);

		const hydrateProbe2 = await client.callTool({
			name: "session_get_item",
			arguments: { sessionId, questionId: probe2Id },
		});
		assert.equal((hydrateProbe2.structuredContent as { status: string }).status, "answered");
		assert.equal((hydrateProbe2.structuredContent as { answer: { dismissed: boolean } }).answer.dismissed, true);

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

		// Valid predict AND check quizzes both have needsReveal === false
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

		// Submit answer returns FULL revealedPayload (question, options, mode, kind, explanation)
		const ansPredict = await client.callTool({
			name: "submit_answer",
			arguments: { sessionId, values: ["mul"], confidence: 70 },
		});
		const ansSc = ansPredict.structuredContent as Record<string, unknown>;
		assert.equal(ansSc.correct, true);
		assert.equal(ansSc.question, "Predict what happens to $f(g(x))$?");
		assert.equal(ansSc.mode, "single-select");
		assert.equal(ansSc.kind, "quiz");
		assert.equal(ansSc.explanation, "Composed rates multiply.");
		assert.ok(Array.isArray(ansSc.options) && ansSc.options.length === 2);

		const goodCheck = await client.callTool({
			name: "quiz",
			arguments: {
				sessionId,
				type: "check",
				nodeId: "chain",
				question: "Derivative of $\\sin(2x)$?",
				options: [
					{ label: "$2\\cos(2x)$", value: "2cos" },
					{ label: "$\\cos(2x)$", value: "cos" },
				],
				explanation: "Outer $\\cos(2x)$ times inner $2$.",
				correctAnswer: "2cos",
			},
		});
		assert.equal((goodCheck.structuredContent as { needsReveal: boolean }).needsReveal, false);
		await client.callTool({
			name: "submit_answer",
			arguments: { sessionId, choiceLetters: ["A"], confidence: 90 },
		});

		// Coverage tracks uncovered teaching steps, and graph_merge_findings marks them covered
		const digestBefore = await client.callTool({
			name: "graph_session_digest",
			arguments: { sessionId },
		});
		const covBefore = (digestBefore.structuredContent as { coverage: { uncoveredSteps: number } }).coverage;
		assert.equal(covBefore.uncoveredSteps, 2);

		await client.callTool({
			name: "graph_merge_findings",
			arguments: {
				sourceId: sessionId,
				findings: {
					propositions: [
						{ id: "p1", name: "Chain rule", statement: "Composed rates multiply.", aliases: [] },
					],
					chains: [],
				},
				verdicts: { links: [] },
			},
		});

		const statusAfter = await client.callTool({
			name: "session_status",
			arguments: { sessionId },
		});
		const covAfter = (statusAfter.structuredContent as { coverage: { coveredSteps: number; uncoveredSteps: number } }).coverage;
		assert.equal(covAfter.coveredSteps, 2);
		assert.equal(covAfter.uncoveredSteps, 0);
	});
});
