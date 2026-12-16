import { randomBytes } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveTargetId } from "../../core/chains.ts";
import {
	compactSurfaceSummary,
	computeCalibrationReport,
	computeEvidenceBatchDeltas,
	deriveCognitiveSnapshot,
	deriveRatingFromManualOutcome,
	mergeMisconceptionEvents,
	selectReviewQueue,
} from "../../core/cognitive/index.ts";
import type {
	CognitiveSnapshot,
	EvidenceEvent,
	EvidenceMode,
	EvidenceOutcome,
	EvidenceSource,
	FsrsRating,
	HintRung,
	MisconceptionEvent,
	MisconceptionRecord,
	MisconceptionSeverity,
	MissClass,
	NodeUpdateDelta,
} from "../../core/contracts/cognitive.ts";
import { getGraph, type DerivedGraph } from "../../core/graph.ts";
import type { McpServerContext } from "../context.ts";
import { healBoolean, healEnum, healJson, healNullableEnum, healNumber } from "../heal.ts";

function newEvidenceId(): string {
	return `ev_${randomBytes(6).toString("hex")}`;
}

function newMisconceptionId(): string {
	return `mc_${randomBytes(6).toString("hex")}`;
}

function parseStringArrayArg(raw: unknown): unknown {
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!trimmed) return [];
		try {
			const parsed: unknown = JSON.parse(trimmed);
			if (Array.isArray(parsed)) return parsed;
			if (typeof parsed === "string" && parsed.trim()) return [parsed.trim()];
		} catch {
			return [trimmed];
		}
	}
	return raw;
}

export function resolveGraphNodeRefs(
	ctx: McpServerContext,
	refs: ReadonlyArray<string>,
): { resolvedIds: string[]; unknown: string[]; graph: DerivedGraph } {
	const graph = getGraph(ctx.graphStore);
	const resolvedIds: string[] = [];
	const unknown: string[] = [];
	for (const raw of refs) {
		const id = resolveTargetId(raw, graph.nodes);
		if (id === null) unknown.push(raw);
		else if (!resolvedIds.includes(id)) resolvedIds.push(id);
	}
	return { resolvedIds, unknown, graph };
}

export function buildCognitiveSnapshotForCtx(
	ctx: McpServerContext,
	now?: string,
): { graph: DerivedGraph; snapshot: CognitiveSnapshot } {
	const graph = getGraph(ctx.graphStore);
	const evidence = ctx.cognitiveStore.readEvidence();
	const misconceptionEvents = ctx.cognitiveStore.readMisconceptionEvents();
	const snapshot = deriveCognitiveSnapshot({
		propositions: graph.nodes,
		chains: graph.chains,
		evidence,
		misconceptionEvents,
		now,
	});
	return { graph, snapshot };
}

export function recordEvidenceEvents(
	ctx: McpServerContext,
	inputs: ReadonlyArray<{
		nodeId: string;
		source: EvidenceSource;
		outcome: EvidenceOutcome;
		rating: FsrsRating;
		at?: string;
		confidence?: number;
		rung?: HintRung | null;
		missClass?: MissClass | null;
		mode?: EvidenceMode;
		sessionId?: string;
		itemId?: string;
		attempts?: number;
		surfaceSummary?: string;
	}>,
	now?: string,
): { events: EvidenceEvent[]; deltas: NodeUpdateDelta[] } {
	if (inputs.length === 0) return { events: [], deltas: [] };
	const graph = getGraph(ctx.graphStore);
	const priorEvidence = ctx.cognitiveStore.readEvidence();
	const misconceptionEvents = ctx.cognitiveStore.readMisconceptionEvents();
	const defaultAt = now ?? new Date().toISOString();

	const events: EvidenceEvent[] = inputs.map((item) => {
		const surface = compactSurfaceSummary(item.surfaceSummary);
		return {
			id: newEvidenceId(),
			at: item.at ?? defaultAt,
			nodeId: item.nodeId,
			source: item.source,
			outcome: item.outcome,
			rating: item.rating,
			...(item.confidence !== undefined ? { confidence: Math.max(0, Math.min(100, Math.round(item.confidence))) } : {}),
			...(item.rung !== undefined ? { rung: item.rung } : {}),
			...(item.missClass !== undefined ? { missClass: item.missClass } : {}),
			...(item.mode ? { mode: item.mode } : {}),
			...(item.sessionId ? { sessionId: item.sessionId } : {}),
			...(item.itemId ? { itemId: item.itemId } : {}),
			...(item.attempts !== undefined ? { attempts: item.attempts } : {}),
			...(surface ? { surfaceSummary: surface } : {}),
		};
	});

	const deltas = computeEvidenceBatchDeltas({
		propositions: graph.nodes,
		chains: graph.chains,
		priorEvidence,
		newEvents: events,
		misconceptionEvents,
		now: defaultAt,
	});

	for (const ev of events) {
		ctx.cognitiveStore.appendEvidence(ev);
	}

	return { events, deltas };
}

export function recordMisconceptionEntry(
	ctx: McpServerContext,
	input: {
		action: "record" | "resolve" | "regress";
		misconceptionId?: string;
		nodeIds?: string[];
		topic?: string;
		wrongBelief?: string;
		correction?: string;
		severity?: MisconceptionSeverity;
		confidence?: number;
		sessionId?: string;
		evidenceId?: string;
		at?: string;
	},
): { record: MisconceptionRecord | null; error?: string } {
	const existing = mergeMisconceptionEvents(ctx.cognitiveStore.readMisconceptionEvents());
	const at = input.at ?? new Date().toISOString();

	if (input.action === "resolve" || input.action === "regress") {
		if (!input.misconceptionId) {
			return { record: null, error: `misconceptionId is required for action "${input.action}".` };
		}
		const found = existing.find((m) => m.id === input.misconceptionId);
		if (!found) {
			return { record: null, error: `Misconception not found: ${input.misconceptionId}` };
		}
		const ev: MisconceptionEvent = {
			id: found.id,
			action: input.action,
			at,
			...(input.correction?.trim() ? { correction: input.correction.trim() } : {}),
			...(input.severity ? { severity: input.severity } : {}),
			...(input.confidence !== undefined ? { sourceConfidence: Math.max(0, Math.min(100, Math.round(input.confidence))) } : {}),
			...(input.evidenceId ? { evidenceId: input.evidenceId } : {}),
		};
		ctx.cognitiveStore.appendMisconceptionEvent(ev);
		const updated = mergeMisconceptionEvents(ctx.cognitiveStore.readMisconceptionEvents()).find((m) => m.id === found.id) ?? null;
		return { record: updated };
	}

	// action === "record"
	const wrongBelief = input.wrongBelief?.trim();
	const correction = input.correction?.trim();
	if (!input.misconceptionId && (!wrongBelief || !correction)) {
		return {
			record: null,
			error: "Both wrongBelief and correction are required when recording a new misconception.",
		};
	}

	const id = input.misconceptionId?.trim() || newMisconceptionId();
	const ev: MisconceptionEvent = {
		id,
		action: "record",
		at,
		...(input.nodeIds && input.nodeIds.length > 0 ? { nodeIds: input.nodeIds } : {}),
		...(input.topic?.trim() ? { topic: input.topic.trim() } : {}),
		...(wrongBelief ? { wrongBelief } : {}),
		...(correction ? { correction } : {}),
		...(input.severity ? { severity: input.severity } : {}),
		...(input.confidence !== undefined ? { sourceConfidence: Math.max(0, Math.min(100, Math.round(input.confidence))) } : {}),
		...(input.sessionId ? { sessionId: input.sessionId } : {}),
		...(input.evidenceId ? { evidenceId: input.evidenceId } : {}),
	};
	ctx.cognitiveStore.appendMisconceptionEvent(ev);
	const merged = mergeMisconceptionEvents(ctx.cognitiveStore.readMisconceptionEvents()).find((m) => m.id === id) ?? null;
	return { record: merged };
}

function pct(v: number | null): string {
	return v === null ? "n/a" : `${Math.round(v * 100)}%`;
}

export function formatDeltasForModel(deltas: ReadonlyArray<NodeUpdateDelta>): string {
	if (deltas.length === 0) return "";
	const lines: string[] = ["Cognitive engine update (BKT + FSRS + FIRe):"];
	for (const d of deltas) {
		lines.push(
			`- [${d.nodeId}] ${d.name}: BKT ${pct(d.masteryBefore)} -> ${pct(d.masteryAfter)}, ` +
				`FSRS rating=${d.rating}, stability=${d.stabilityAfter.toFixed(1)}d, next due in ${d.intervalDays.toFixed(1)}d`,
		);
		if (d.calibrationSignal.message) {
			lines.push(`  ! Calibration: ${d.calibrationSignal.message}`);
		}
		if (d.fireCredits.length > 0) {
			const creditsStr = d.fireCredits
				.map((fc) => `${fc.nodeId} (+${Math.round(fc.credit * 100)}% credit, S=${fc.stabilityAfter.toFixed(1)}d)`)
				.join(", ");
			lines.push(`  + FIRe implicit credit -> ${creditsStr}`);
		}
		if (d.suspectedWeakPrerequisites.length > 0) {
			const weakStr = d.suspectedWeakPrerequisites
				.map((w) => `[${w.nodeId}] ${w.name} (BKT ${pct(w.mastery)}, R ${pct(w.retrievability)})`)
				.join(", ");
			lines.push(`  ! Suspected weak prerequisite(s): ${weakStr}`);
		}
	}
	return lines.join("\n");
}

const misconceptionInlineSchema = z.object({
	wrongBelief: z.string().min(1).describe("Concise description of the learner's false mental model."),
	correction: z.string().min(1).describe("The true mental model correcting the misconception."),
	severity: z
		.preprocess(healEnum(["low", "medium", "high"]), z.enum(["low", "medium", "high"]))
		.optional(),
});

export function registerCognitiveTools(server: McpServer, ctx: McpServerContext): void {
	server.registerTool(
		"cognitive_due",
		{
			title: "Get Cognitive Review Queue (BKT + FSRS + FIRe)",
			description:
				"Compute the deterministic, prerequisite-aware study/practice queue from BKT mastery, FSRS-5 forgetting curves, " +
				"FIRe implicit repetitions, and active misconceptions. Returns prioritized propositions, recommended practice modes " +
				"(recall/discrimination/composition), prerequisite blocks, active misconceptions, and recent tested surfaces to avoid repeating.",
			inputSchema: z.object({
				limit: z
					.preprocess(healNumber, z.number().int().min(1).max(50))
					.optional()
					.describe("Max recommendations to return (default 10)."),
				sourceId: z.string().optional().describe("Optional filter to propositions touched by one session or notes source."),
				nodeIds: z
					.preprocess(parseStringArrayArg, z.array(z.string().min(1)))
					.optional()
					.describe("Optional subset of proposition IDs or names to rank."),
				includeUnassessed: z
					.preprocess(healBoolean, z.boolean())
					.optional()
					.describe("Include graph propositions with 0 assessments yet (default true)."),
				onlyDueOrWeak: z
					.preprocess(healBoolean, z.boolean())
					.optional()
					.describe("Return only overdue, fragile, unassessed, or misconception items (default false)."),
				now: z.string().optional().describe("Optional ISO timestamp override (primarily for deterministic replay/testing)."),
			}),
		},
		async ({ limit, sourceId, nodeIds, includeUnassessed, onlyDueOrWeak, now }) => {
			const { graph, snapshot } = buildCognitiveSnapshotForCtx(ctx, now);
			if (graph.nodes.length === 0) {
				return {
					content: [{ type: "text", text: "Knowledge graph is empty — no propositions to schedule yet." }],
					structuredContent: {
						evaluatedAt: snapshot.evaluatedAt,
						recommendations: [],
						summary: snapshot.summary,
					},
				};
			}

			let allowed: Set<string> | undefined;
			if (sourceId) {
				allowed = new Set(
					graph.nodes
						.filter((n) => n.provenance.some((pt) => pt.chatId === sourceId))
						.map((n) => n.id),
				);
			}
			if (nodeIds && nodeIds.length > 0) {
				const { resolvedIds, unknown } = resolveGraphNodeRefs(ctx, nodeIds);
				if (unknown.length > 0) {
					return {
						isError: true,
						content: [{ type: "text", text: `Unknown proposition(s): ${JSON.stringify(unknown)}` }],
					};
				}
				const refSet = new Set(resolvedIds);
				allowed = allowed ? new Set([...allowed].filter((id) => refSet.has(id))) : refSet;
			}

			const recommendations = selectReviewQueue(snapshot, graph.nodes, graph.chains, {
				limit: limit ?? 10,
				allowedNodeIds: allowed,
				includeUnassessed: includeUnassessed ?? true,
				onlyDueOrWeak: onlyDueOrWeak ?? false,
			});

			const sum = snapshot.summary;
			const header =
				`Cognitive status: ${sum.totalNodes} node(s) — ` +
				`${sum.masteredCount} mastered, ${sum.dueCount} due, ${sum.fragileCount} fragile/misconception, ` +
				`${sum.unassessedCount} unassessed; active misconceptions: ${sum.activeMisconceptionsCount}` +
				(sum.calibration.brierScore !== null
					? `; calibration Brier=${sum.calibration.brierScore.toFixed(3)}, bias=${(sum.calibration.overconfidenceBias ?? 0) >= 0 ? "+" : ""}${Math.round((sum.calibration.overconfidenceBias ?? 0) * 100)}%`
					: "");

			const lines =
				recommendations.length === 0
					? [header, "No propositions match the requested review filter."]
					: [
							header,
							"",
							"Top recommended targets:",
							...recommendations.map((rec, i) => {
								const reasonsStr = rec.reasons.join(", ") || "maintenance";
								const mcNote =
									rec.activeMisconceptions.length > 0
										? ` | active misconception: "${rec.activeMisconceptions[0]!.wrongBelief}"`
										: "";
								const blockNote =
									rec.blockedBy.length > 0 ? ` | weak prereqs: ${rec.blockedBy.join(", ")}` : "";
								const unblockNote =
									rec.unblocks.length > 0 ? ` | unblocks: ${rec.unblocks.join(", ")}` : "";
								return (
									`${i + 1}. [${rec.nodeId}] ${rec.name} — mode: ${rec.recommendedMode}, status: ${rec.status}, ` +
									`BKT=${pct(rec.mastery)}, R=${pct(rec.retrievability)}, reasons=[${reasonsStr}]${mcNote}${blockNote}${unblockNote}`
								);
							}),
						];

			return {
				content: [{ type: "text", text: lines.join("\n") }],
				structuredContent: {
					evaluatedAt: snapshot.evaluatedAt,
					summary: snapshot.summary,
					recommendations,
				},
			};
		},
	);

	server.registerTool(
		"cognitive_node_state",
		{
			title: "Inspect Node Cognitive State",
			description:
				"Read detailed BKT mastery, FSRS-5 memory stability/retrievability/due date, FIRe implicit reviews, " +
				"prerequisite readiness, active/repaired misconceptions, recent tested surfaces, and confidence calibration for specific proposition(s).",
			inputSchema: z.object({
				nodeIds: z
					.preprocess(parseStringArrayArg, z.array(z.string().min(1)).min(1))
					.describe("Proposition IDs (`n_...`) or exact names from the knowledge graph."),
				now: z.string().optional().describe("Optional ISO timestamp override."),
			}),
		},
		async ({ nodeIds, now }) => {
			const { resolvedIds, unknown, graph } = resolveGraphNodeRefs(ctx, nodeIds);
			if (unknown.length > 0) {
				return {
					isError: true,
					content: [{ type: "text", text: `Unknown proposition(s): ${JSON.stringify(unknown)}` }],
				};
			}

			const { snapshot } = buildCognitiveSnapshotForCtx(ctx, now);
			const byId = new Map(graph.nodes.map((n) => [n.id, n]));
			const states = resolvedIds
				.map((id) => ({
					nodeId: id,
					name: byId.get(id)?.name ?? id,
					statement: byId.get(id)?.statement ?? "",
					state: snapshot.nodes[id]!,
				}))
				.filter((item) => Boolean(item.state));

			const lines = states.map(({ nodeId, name, state }) => {
				const parts = [
					`[${nodeId}] ${name} (${state.status})`,
					`  BKT mastery: ${pct(state.bkt.mastery)} (${state.bkt.observations} obs: ${state.bkt.correctCount} ok, ${state.bkt.partialCount} partial, ${state.bkt.incorrectCount} miss)`,
					`  FSRS: S=${state.fsrs.stability.toFixed(2)}d, D=${state.fsrs.difficulty.toFixed(2)}, R=${pct(state.retrievability)}, due=${state.fsrs.dueAt ?? "unscheduled"}, reps=${state.fsrs.reps}, lapses=${state.fsrs.lapses}, FIRe implicit=${state.fsrs.implicitReviews}`,
					...(state.weakPrerequisites.length > 0 ? [`  Weak prerequisites: ${state.weakPrerequisites.join(", ")}`] : []),
					...(state.activeMisconceptions.length > 0
						? [
								`  Active misconceptions: ${state.activeMisconceptions.map((m) => `[${m.id}] "${m.wrongBelief}" -> "${m.correction}"`).join("; ")}`,
							]
						: []),
					...(state.recentSurfaces.length > 0
						? [`  Recent tested surfaces (avoid repeating): ${state.recentSurfaces.slice(0, 3).join(" | ")}`]
						: []),
				];
				return parts.join("\n");
			});

			return {
				content: [{ type: "text", text: lines.join("\n\n") }],
				structuredContent: {
					evaluatedAt: snapshot.evaluatedAt,
					nodes: states,
				},
			};
		},
	);

	server.registerTool(
		"cognitive_record_evidence",
		{
			title: "Record Cognitive Assessment Evidence",
			description:
				"Record learner assessment evidence on one or more knowledge-graph propositions (e.g., after grading a free-recall `explain` " +
				"response or an off-card check). Deterministically updates BKT mastery, FSRS-5 schedule, FIRe upstream credit, and calibration metrics.",
			inputSchema: z.object({
				nodeIds: z
					.preprocess(parseStringArrayArg, z.array(z.string().min(1)).min(1))
					.describe("Proposition IDs (`n_...`) or names exercised by this assessment."),
				outcome: z
					.preprocess(
						healEnum(["correct", "partial", "incorrect", "dont_know"]),
						z.enum(["correct", "partial", "incorrect", "dont_know"]),
					)
					.describe("Graded outcome: correct, partial, incorrect, or dont_know."),
				source: z
					.preprocess(
						healEnum(["practice", "quiz", "explain", "probe", "recall", "manual"]),
						z.enum(["practice", "quiz", "explain", "probe", "recall", "manual"]),
					)
					.optional()
					.describe("Assessment source (default: explain)."),
				rating: z
					.preprocess(healNumber, z.number().int().min(1).max(4))
					.optional()
					.describe("Optional explicit FSRS rating override (1=Again, 2=Hard, 3=Good, 4=Easy)."),
				confidence: z
					.preprocess(healNumber, z.number().min(0).max(100))
					.optional()
					.describe("Optional learner stated confidence (0-100)."),
				rung: z
					.preprocess(
						healNullableEnum(["R0", "R1", "R2", "R3", "R4", "R5"]),
						z.enum(["R0", "R1", "R2", "R3", "R4", "R5"]).nullable(),
					)
					.optional(),
				missClass: z
					.preprocess(
						healNullableEnum(["cue", "discrimination", "execution", "careless", "structural"]),
						z.enum(["cue", "discrimination", "execution", "careless", "structural"]).nullable(),
					)
					.optional(),
				mode: z
					.preprocess(
						healEnum(["recall", "discrimination", "composition", "predict", "check", "probe"]),
						z.enum(["recall", "discrimination", "composition", "predict", "check", "probe"]),
					)
					.optional(),
				surfaceSummary: z.string().optional().describe("Short summary of the question/problem surface for anti-memorization."),
				sessionId: z.string().optional(),
				itemId: z.string().optional(),
				at: z.string().optional().describe("Optional ISO timestamp."),
				misconception: z.preprocess(healJson(), misconceptionInlineSchema).optional(),
			}),
		},
		async (args) => {
			const { resolvedIds, unknown } = resolveGraphNodeRefs(ctx, args.nodeIds);
			if (unknown.length > 0) {
				return {
					isError: true,
					content: [{ type: "text", text: `Unknown proposition(s): ${JSON.stringify(unknown)}` }],
				};
			}

			const rating = (args.rating ??
				deriveRatingFromManualOutcome({
					outcome: args.outcome,
					confidence: args.confidence,
					rung: args.rung ?? null,
				})) as FsrsRating;

			const { events, deltas } = recordEvidenceEvents(
				ctx,
				resolvedIds.map((nodeId) => ({
					nodeId,
					source: args.source ?? "explain",
					outcome: args.outcome,
					rating,
					at: args.at,
					confidence: args.confidence,
					rung: args.rung,
					missClass: args.missClass,
					mode: args.mode,
					sessionId: args.sessionId,
					itemId: args.itemId,
					surfaceSummary: args.surfaceSummary,
				})),
				args.at,
			);

			let recordedMisconception: MisconceptionRecord | null = null;
			if (args.misconception) {
				const res = recordMisconceptionEntry(ctx, {
					action: "record",
					nodeIds: resolvedIds,
					wrongBelief: args.misconception.wrongBelief,
					correction: args.misconception.correction,
					severity: args.misconception.severity,
					confidence: args.confidence,
					sessionId: args.sessionId,
					evidenceId: events[0]?.id,
					at: args.at,
				});
				recordedMisconception = res.record;
			}

			const textParts = [formatDeltasForModel(deltas)];
			if (recordedMisconception) {
				textParts.push(
					`Recorded misconception [${recordedMisconception.id}] (${recordedMisconception.severity}): "${recordedMisconception.wrongBelief}" -> "${recordedMisconception.correction}"`,
				);
			}

			return {
				content: [{ type: "text", text: textParts.filter(Boolean).join("\n") }],
				structuredContent: {
					recorded: events.length,
					deltas,
					...(recordedMisconception ? { misconception: recordedMisconception } : {}),
				},
			};
		},
	);

	server.registerTool(
		"cognitive_record_misconception",
		{
			title: "Record, Resolve, or Regress a Learner Misconception",
			description:
				"Track specific learner misconceptions in the persistent cognitive ledger (`record` creates or increments an active misconception, " +
				"`resolve` marks it repaired after successful verification, `regress` reopens a previously repaired misconception).",
			inputSchema: z.object({
				action: z
					.preprocess(healEnum(["record", "resolve", "regress"]), z.enum(["record", "resolve", "regress"]))
					.describe("Action: record, resolve, or regress."),
				misconceptionId: z
					.string()
					.optional()
					.describe("Existing misconception ID (`mc_...`) required for resolve/regress, or optional to update/increment on record."),
				nodeIds: z
					.preprocess(parseStringArrayArg, z.array(z.string().min(1)))
					.optional()
					.describe("Optional knowledge-graph proposition IDs or names linked to this misconception."),
				topic: z.string().optional().describe("Optional topic label if the misconception is not yet in the knowledge graph."),
				wrongBelief: z.string().optional().describe("The false mental model the learner exhibited (required for new record)."),
				correction: z.string().optional().describe("The accurate mental model correcting it (required for new record)."),
				severity: z
					.preprocess(healEnum(["low", "medium", "high"]), z.enum(["low", "medium", "high"]))
					.optional()
					.describe("Defaults to `high` when confidence >= 70%, otherwise `medium`."),
				confidence: z
					.preprocess(healNumber, z.number().min(0).max(100))
					.optional()
					.describe("Optional learner stated confidence (0-100) when the misconception surfaced."),
				sessionId: z.string().optional(),
				evidenceId: z.string().optional(),
			}),
		},
		async (args) => {
			let resolvedNodeIds: string[] | undefined;
			if (args.nodeIds && args.nodeIds.length > 0) {
				const { resolvedIds, unknown } = resolveGraphNodeRefs(ctx, args.nodeIds);
				if (unknown.length > 0) {
					return {
						isError: true,
						content: [{ type: "text", text: `Unknown proposition(s): ${JSON.stringify(unknown)}` }],
					};
				}
				resolvedNodeIds = resolvedIds;
			}

			const { record, error } = recordMisconceptionEntry(ctx, {
				action: args.action,
				misconceptionId: args.misconceptionId,
				nodeIds: resolvedNodeIds,
				topic: args.topic,
				wrongBelief: args.wrongBelief,
				correction: args.correction,
				severity: args.severity,
				confidence: args.confidence,
				sessionId: args.sessionId,
				evidenceId: args.evidenceId,
			});

			if (error || !record) {
				return {
					isError: true,
					content: [{ type: "text", text: error ?? "Failed to update misconception." }],
				};
			}

			return {
				content: [
					{
						type: "text",
						text:
							`Misconception [${record.id}] (${record.status}, severity=${record.severity}, occurrences=${record.occurrences}): ` +
							`"${record.wrongBelief}" -> "${record.correction}"`,
					},
				],
				structuredContent: { misconception: record },
			};
		},
	);

	server.registerTool(
		"cognitive_calibration",
		{
			title: "Get Confidence Calibration & Misconceptions Report",
			description:
				"Analyze learner confidence calibration (Brier score, ECE, overconfidence bias, hypercorrection misses, lucky guesses) " +
				"and list active or repaired misconceptions across the knowledge graph.",
			inputSchema: z.object({
				includeRepaired: z
					.preprocess(healBoolean, z.boolean())
					.optional()
					.describe("Include repaired misconceptions in the list (default false)."),
				nodeIds: z
					.preprocess(parseStringArrayArg, z.array(z.string().min(1)))
					.optional()
					.describe("Optional subset of proposition IDs or names to filter by."),
				now: z.string().optional().describe("Optional ISO timestamp override."),
			}),
		},
		async ({ includeRepaired, nodeIds, now }) => {
			let filterSet: Set<string> | undefined;
			if (nodeIds && nodeIds.length > 0) {
				const { resolvedIds, unknown } = resolveGraphNodeRefs(ctx, nodeIds);
				if (unknown.length > 0) {
					return {
						isError: true,
						content: [{ type: "text", text: `Unknown proposition(s): ${JSON.stringify(unknown)}` }],
					};
				}
				filterSet = new Set(resolvedIds);
			}

			const { snapshot } = buildCognitiveSnapshotForCtx(ctx, now);
			const allEvidence = ctx.cognitiveStore.readEvidence();
			const filteredEvidence = filterSet ? allEvidence.filter((e) => filterSet.has(e.nodeId)) : allEvidence;
			const allMisconceptions = filterSet
				? snapshot.misconceptions.filter((m) => m.nodeIds.some((id) => filterSet.has(id)))
				: snapshot.misconceptions;
			const shownMisconceptions = includeRepaired
				? allMisconceptions
				: allMisconceptions.filter((m) => m.status !== "repaired");

			const cal = filterSet
				? computeCalibrationReport(filteredEvidence)
				: snapshot.summary.calibration;

			const lines: string[] = [
				cal.sampleSize === 0
					? "Confidence calibration: no confidence-tagged observations recorded yet."
					: `Confidence calibration (n=${cal.sampleSize}): Brier=${cal.brierScore?.toFixed(3)}, ECE=${cal.ece?.toFixed(3)}, ` +
						`bias=${(cal.overconfidenceBias ?? 0) >= 0 ? "+" : ""}${Math.round((cal.overconfidenceBias ?? 0) * 100)}%, ` +
						`accuracy=${pct(cal.accuracy)}, meanConfidence=${pct(cal.meanConfidence)}, ` +
						`hypercorrection misses=${cal.hypercorrectionCount}, lucky guesses=${cal.luckyGuessCount}`,
			];

			if (shownMisconceptions.length === 0) {
				lines.push("Misconceptions: none active.");
			} else {
				lines.push(`Misconceptions (${shownMisconceptions.length}):`);
				for (const m of shownMisconceptions) {
					lines.push(
						`- [${m.id}] (${m.status}, ${m.severity}, x${m.occurrences}) ` +
							`"${m.wrongBelief}" -> "${m.correction}"` +
							(m.nodeIds.length > 0 ? ` [nodes: ${m.nodeIds.join(", ")}]` : m.topic ? ` [topic: ${m.topic}]` : ""),
					);
				}
			}

			return {
				content: [{ type: "text", text: lines.join("\n") }],
				structuredContent: {
					evaluatedAt: snapshot.evaluatedAt,
					calibration: cal,
					misconceptions: shownMisconceptions,
				},
			};
		},
	);
}
