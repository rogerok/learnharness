import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { getGraph, mergeFindings } from "../src/core/graph.ts";
import { evaluateMathExpression, validateMathExpression } from "../src/core/sandbox-math.ts";
import { createServerContext } from "../src/mcp/context.ts";
import { createLearnHarnessMcpServer } from "../src/mcp/server.ts";

test("sandbox math parser evaluates expressions safely without eval", () => {
	assert.equal(evaluateMathExpression("2 + 3 * 4"), 14);
	assert.equal(evaluateMathExpression("2 ^ 3 ^ 2"), 512); // right-associative power
	assert.equal(evaluateMathExpression("-3^2"), -9);
	assert.equal(Math.round(evaluateMathExpression("(1 + (19/81)*(t/S))^(-0.5)", { t: 10, S: 10 }) * 1000) / 1000, 0.9);
	assert.equal(evaluateMathExpression("t >= S ? 1 : 0", { t: 12, S: 10 }), 1);
	assert.equal(evaluateMathExpression("t >= S ? 1 : 0", { t: 5, S: 10 }), 0);
	assert.equal(evaluateMathExpression("clamp(x, 0, 10)", { x: 25 }), 10);
	assert.equal(Math.round(evaluateMathExpression("sigmoid(0)") * 100) / 100, 0.5);
	assert.equal(Number.isNaN(evaluateMathExpression("1 / 0")), true);

	assert.equal(validateMathExpression("sin(x) + cos(pi)", { x: 1 }).ok, true);
	assert.equal(validateMathExpression("evilFn(1)", {}).ok, false);
	assert.equal(validateMathExpression("unknownVar + 1", {}).ok, false);
	assert.equal(validateMathExpression("1 + (2 * 3", {}).ok, false);
});

test("MCP simulate enforces no-leak Predict -> Simulate gate, validates formulas, and updates cognitive engine", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sandbox-test-"));
	const ctx = createServerContext(dir);
	const { server } = createLearnHarnessMcpServer(ctx);
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "sandbox-test-client", version: "1.0.0" });
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

	try {
		// Seed a chain in the knowledge graph: Base -> FSRS
		const ses = ctx.sessionStore.createSession({ kind: "teaching", title: "Memory Curves" });
		mergeFindings(
			ses.id,
			{
				propositions: [
					{ id: "p1", name: "Memory stability", statement: "Stability S is the interval where retrievability hits 90%.", aliases: [] },
					{ id: "p2", name: "FSRS forgetting curve", statement: "R(t, S) = (1 + 19/81 * t/S)^(-0.5).", aliases: [] },
				],
				chains: [{ premises: ["p1"], conclusion: "p2" }],
			},
			{ links: [] },
			{ chatStore: ctx.sessionStore, graphStore: ctx.graphStore },
			{ foldedAt: "2026-12-01T00:00:00.000Z" },
		);
		const nodes = getGraph(ctx.graphStore).nodes;
		const baseId = nodes.find((n) => n.name === "Memory stability")!.id;
		const fsrsId = nodes.find((n) => n.name === "FSRS forgetting curve")!.id;

		// 1. Invalid formula rejected cleanly
		const badSim = await client.callTool({
			name: "simulate",
			arguments: {
				kind: "parametric",
				title: "Broken plot",
				controls: [{ id: "S", label: "Stability", min: 1, max: 30, step: 1, defaultValue: 10 }],
				readouts: [{ label: "Bad", expr: "nonexistentVar * 2" }],
			},
		});
		assert.equal(badSim.isError, true);

		// 2. Parametric Predict -> Simulate hides correctAnswer & explanation until submitted
		const simRes = await client.callTool({
			name: "simulate",
			arguments: {
				kind: "parametric",
				title: "FSRS-5 Forgetting Curve",
				subtitle: "Explore how memory stability S shapes retention R(t).",
				controls: [
					{ id: "S", label: "Stability", min: 1, max: 30, step: 1, defaultValue: 10, unit: "d" },
					{ id: "t", label: "Elapsed", min: 0, max: 40, step: 1, defaultValue: 10, unit: "d" },
				],
				readouts: [{ label: "Retention", expr: "100 * (1 + (19/81) * (t / S)) ^ (-0.5)", unit: "%", decimals: 1 }],
				plot: {
					xVar: "x",
					xMin: 0,
					xMax: 40,
					yMin: 0,
					yMax: 100,
					series: [{ label: "R(t)", expr: "100 * (1 + (19/81) * (x / S)) ^ (-0.5)" }],
					markers: [{ label: "Now", xExpr: "t", yExpr: "100 * (1 + (19/81) * (t / S)) ^ (-0.5)" }],
				},
				callouts: [{ whenExpr: "t >= S", tone: "warn", text: "Below 90% target retention — review is due!" }],
				prediction: {
					prompt: "When elapsed days t equals stability S, what is R(t)?",
					options: [
						{ label: "50%", value: "50" },
						{ label: "90%", value: "90" },
					],
					correctAnswer: "90",
					explanation: "SECRET_EXPLANATION_FSRS_90",
					graphNodeIds: [fsrsId],
				},
			},
		});
		assert.notEqual(simRes.isError, true);
		assert.equal(JSON.stringify(simRes).includes("SECRET_EXPLANATION_FSRS_90"), false);

		const simSc = simRes.structuredContent as {
			sandboxId: string;
			locked: boolean;
			prediction?: { correctAnswer?: string; explanation?: string };
		};
		assert.equal(simSc.locked, true);
		assert.equal(simSc.prediction?.correctAnswer, undefined);
		assert.equal(simSc.prediction?.explanation, undefined);

		// Hydrate while locked still does not leak
		const hydLocked = await client.callTool({
			name: "sandbox_get_item",
			arguments: { sandboxId: simSc.sandboxId },
		});
		assert.equal(JSON.stringify(hydLocked).includes("SECRET_EXPLANATION_FSRS_90"), false);

		// 3. Submitting correct prediction unlocks sandbox, reveals explanation, and fires BKT + FIRe credit on baseId!
		const predSub = await client.callTool({
			name: "sandbox_submit_prediction",
			arguments: {
				sandboxId: simSc.sandboxId,
				selectedValue: "90",
				confidence: 90,
			},
		});
		assert.notEqual(predSub.isError, true);
		const unlocked = predSub.structuredContent as {
			locked: boolean;
			prediction: {
				correctAnswer: string;
				explanation: string;
				submission: {
					correct: boolean;
					cognitiveDeltas: Array<{ nodeId: string; fireCredits: Array<{ nodeId: string }> }>;
				};
			};
		};
		assert.equal(unlocked.locked, false);
		assert.equal(unlocked.prediction.correctAnswer, "90");
		assert.equal(unlocked.prediction.explanation, "SECRET_EXPLANATION_FSRS_90");
		assert.equal(unlocked.prediction.submission.correct, true);
		assert.equal(unlocked.prediction.submission.cognitiveDeltas[0]?.nodeId, fsrsId);
		assert.equal(unlocked.prediction.submission.cognitiveDeltas[0]?.fireCredits[0]?.nodeId, baseId);

		// 4. Unlocked stepper & compare sandboxes work directly
		const stepRes = await client.callTool({
			name: "simulate",
			arguments: {
				kind: "stepper",
				title: "@implicit Desugaring",
				steps: [
					{ title: "Source", explanation: "Developer writes `let wait : Seconds = Minutes 2`.", state: { expr: "Minutes 2" } },
					{ title: "Typechecked", explanation: "Compiler inserts `into`.", state: { expr: "into (Minutes 2)" } },
				],
			},
		});
		assert.notEqual(stepRes.isError, true);
		assert.equal((stepRes.structuredContent as { locked: boolean }).locked, false);

		const cmpRes = await client.callTool({
			name: "simulate",
			arguments: {
				kind: "compare",
				title: "Static vs Dynamic Coercion",
				cases: [
					{ title: "@implicit Into", summary: "Resolved at compile time.", worksWhen: ["Unique instance exists"], breaksWhen: ["Ambiguous targets"] },
					{ title: "JS Coercion", summary: "Resolved at runtime.", worksWhen: ["Quick scripts"], breaksWhen: ["Mixed strings & numbers"] },
				],
			},
		});
		assert.notEqual(cmpRes.isError, true);
		assert.equal((cmpRes.structuredContent as { locked: boolean }).locked, false);
	} finally {
		await client.close();
		await server.close();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
