import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { getGraph, graphSessionIndex, graphSessionPropositions, graphSnapshot, mergeFindings } from "../src/core/graph.ts";
import { deleteChatTraces, deleteNodeTraces } from "../src/core/graph-deletion.ts";
import { settleGraphLayout } from "../src/core/layout-settle.ts";
import { createPropositionCandidateSearch, propositionCandidateBatch } from "../src/core/proposition-candidates.ts";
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
