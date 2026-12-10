import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServerContext } from "../src/mcp/context.ts";
import { createLearnHarnessMcpServer } from "../src/mcp/server.ts";

async function withClient(fn: (client: Client) => Promise<void>) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-heal-test-"));
	const ctx = createServerContext(dir);
	const { server } = createLearnHarnessMcpServer(ctx);
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "heal-test-client", version: "1.0.0" });
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
	try {
		await fn(client);
	} finally {
		await client.close();
		await server.close();
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

test("MCP argument healers accept stringified enums, booleans, numbers, nulls, and JSON arrays/objects", async () => {
	await withClient(async (client) => {
		// 1. session_start with quoted enum and stringified selectedNodeIds
		const startTeach = await client.callTool({
			name: "session_start",
			arguments: {
				kind: "\"teaching\"",
				title: "Healed Teaching",
			},
		});
		assert.notEqual(startTeach.isError, true);
		const teachId = (startTeach.structuredContent as { sessionId: string }).sessionId;

		// 2. probe with JSON-stringified options, string boolean multiSelect, JSON-stringified correctAnswer
		const probeRes = await client.callTool({
			name: "probe",
			arguments: {
				sessionId: teachId,
				question: "Pick both primes",
				options: JSON.stringify([
					{ label: "2", value: "two" },
					{ label: "3", value: "three" },
					{ label: "4", value: "four" },
				]),
				multiSelect: "true",
				explanation: "2 and 3 are prime.",
				correctAnswer: JSON.stringify(["two", "three"]),
			},
		});
		assert.notEqual(probeRes.isError, true);

		// 3. submit_answer with JSON-stringified values and string confidence
		const submitRes = await client.callTool({
			name: "submit_answer",
			arguments: {
				sessionId: teachId,
				values: JSON.stringify(["two", "three"]),
				confidence: "90",
				dontKnow: "false",
			},
		});
		assert.notEqual(submitRes.isError, true);
		assert.equal((submitRes.structuredContent as { correct: boolean }).correct, true);

		// 4. probe_done with JSON-stringified assessment
		const doneRes = await client.callTool({
			name: "probe_done",
			arguments: {
				sessionId: teachId,
				assessment: JSON.stringify({
					strands: [{ strand: "primes", assessment: "solid" }],
					summary: "Ready for number theory.",
				}),
			},
		});
		assert.notEqual(doneRes.isError, true);

		await client.callTool({
			name: "plan_init",
			arguments: { sessionId: teachId, mermaid: "graph TD\n  p[Primes] --> f[Factorization]" },
		});

		// 5. quiz with quoted/debris enum "\"predict\"" and ":check"
		const qPredict = await client.callTool({
			name: "quiz",
			arguments: {
				sessionId: teachId,
				type: "\"predict\"",
				nodeId: "p",
				question: "Is 1 prime?",
				options: JSON.stringify([
					{ label: "Yes", value: "yes" },
					{ label: "No", value: "no" },
				]),
				explanation: "1 is a unit, not prime.",
				correctAnswer: "\"no\"",
			},
		});
		assert.notEqual(qPredict.isError, true);
		assert.equal((qPredict.structuredContent as { questionType: string }).questionType, "predict");

		const qCheck = await client.callTool({
			name: "quiz",
			arguments: {
				sessionId: teachId,
				type: ":check",
				nodeId: "p",
				question: "Smallest prime?",
				options: [
					{ label: "2", value: "2" },
					{ label: "3", value: "3" },
				],
				explanation: "2 is the smallest prime.",
				correctAnswer: "2",
			},
		});
		assert.notEqual(qCheck.isError, true);
		assert.equal((qCheck.structuredContent as { questionType: string }).questionType, "check");

		// 6. graph_merge_findings with JSON-stringified findings and verdicts
		const mergeRes = await client.callTool({
			name: "graph_merge_findings",
			arguments: {
				sourceId: teachId,
				findings: JSON.stringify({
					propositions: [{ id: "p1", name: "Unit 1", statement: "1 is not prime.", aliases: [] }],
					chains: [],
				}),
				verdicts: JSON.stringify({ links: [] }),
			},
		});
		assert.notEqual(mergeRes.isError, true);

		// 7. Practice problem + conclude with "\"recall\"", "null" rung/missClass, "false" retest
		const startPrac = await client.callTool({
			name: "session_start",
			arguments: { kind: "`practice`", title: "Healed Practice" },
		});
		assert.notEqual(startPrac.isError, true);
		const pracId = (startPrac.structuredContent as { sessionId: string }).sessionId;

		const probRes = await client.callTool({
			name: "problem",
			arguments: {
				sessionId: pracId,
				statement: "Factor 12.",
				mode: "\"recall\"",
				modelSolution: "12 = 2^2 * 3",
			},
		});
		assert.notEqual(probRes.isError, true);

		const concRes = await client.callTool({
			name: "conclude",
			arguments: {
				sessionId: pracId,
				outcome: "\"solved\"",
				verdict: "Clean factorization.",
				rung: "null",
				missClass: "none",
				retest: "false",
			},
		});
		assert.notEqual(concRes.isError, true);
		const concSc = concRes.structuredContent as { rung: unknown; missClass: unknown; retest: boolean };
		assert.equal(concSc.rung, null);
		assert.equal(concSc.missClass, null);
		assert.equal(concSc.retest, false);
	});
});
