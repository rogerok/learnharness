import { randomBytes } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { classifyConfidenceSignal, deriveRatingFromQuiz } from "../../core/cognitive/index.ts";
import type { NodeUpdateDelta } from "../../core/contracts/cognitive.ts";
import type {
	PublicSandboxPayload,
	SandboxPredictionSubmission,
	SandboxRecord,
	SandboxSpec,
} from "../../core/contracts/sandbox.ts";
import { evaluateMathExpression, validateMathExpression } from "../../core/sandbox-math.ts";
import type { McpServerContext } from "../context.ts";
import { healBoolean, healEnum, healJson, healNumber } from "../heal.ts";
import { registerUiTool } from "../ui/register.ts";
import { UI_URIS } from "../ui/uris.ts";
import { formatDeltasForModel, recordEvidenceEvents, resolveGraphNodeRefs } from "./cognitive.ts";

function newSandboxId(): string {
	return `sbx_${randomBytes(6).toString("hex")}`;
}

export function buildPublicSandboxPayload(record: SandboxRecord): PublicSandboxPayload {
	const { spec, submission } = record;
	const hasPrediction = Boolean(spec.prediction);
	const locked = hasPrediction && !submission;

	return {
		sandboxId: record.id,
		...(record.sessionId ? { sessionId: record.sessionId } : {}),
		kind: spec.kind,
		title: spec.title,
		...(spec.subtitle ? { subtitle: spec.subtitle } : {}),
		locked,
		...(spec.steps ? { steps: spec.steps } : {}),
		...(spec.controls ? { controls: spec.controls } : {}),
		...(spec.readouts ? { readouts: spec.readouts } : {}),
		...(spec.plot ? { plot: spec.plot } : {}),
		...(spec.bars ? { bars: spec.bars } : {}),
		...(spec.callouts ? { callouts: spec.callouts } : {}),
		...(spec.cases ? { cases: spec.cases } : {}),
		...(spec.prediction
			? {
					prediction: {
						prompt: spec.prediction.prompt,
						...(spec.prediction.options ? { options: spec.prediction.options } : {}),
						submitted: Boolean(submission),
						...(submission ? { submission } : {}),
						// Reveal hidden answer & explanation ONLY once submitted/unlocked
						...(!locked && spec.prediction.correctAnswer ? { correctAnswer: spec.prediction.correctAnswer } : {}),
						...(!locked && spec.prediction.explanation ? { explanation: spec.prediction.explanation } : {}),
					},
				}
			: {}),
	};
}

function validateSpec(spec: SandboxSpec): string[] {
	const errors: string[] = [];

	if (spec.kind === "stepper") {
		if (!spec.steps || spec.steps.length < 2) {
			errors.push('kind="stepper" requires at least 2 entries in `steps`.');
		}
	} else if (spec.kind === "compare") {
		if (!spec.cases || spec.cases.length < 2) {
			errors.push('kind="compare" requires at least 2 entries in `cases`.');
		}
	} else if (spec.kind === "parametric") {
		if (!spec.controls || spec.controls.length === 0) {
			errors.push('kind="parametric" requires at least 1 control in `controls`.');
		}
		const hasViz =
			(spec.readouts && spec.readouts.length > 0) ||
			Boolean(spec.plot) ||
			(spec.bars && spec.bars.length > 0);
		if (!hasViz) {
			errors.push('kind="parametric" requires at least one of `readouts`, `plot`, or `bars`.');
		}

		const sampleVars: Record<string, number> = {};
		const seenControlIds = new Set<string>();
		for (const ctrl of spec.controls ?? []) {
			if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(ctrl.id)) {
				errors.push(`Control id "${ctrl.id}" must be a valid math identifier (letters, digits, underscore).`);
			}
			if (seenControlIds.has(ctrl.id)) {
				errors.push(`Duplicate control id "${ctrl.id}".`);
			}
			seenControlIds.add(ctrl.id);
			if (!(ctrl.max > ctrl.min)) {
				errors.push(`Control "${ctrl.id}" must have max > min.`);
			}
			if (!(ctrl.step > 0)) {
				errors.push(`Control "${ctrl.id}" must have step > 0.`);
			}
			sampleVars[ctrl.id] = ctrl.defaultValue;
		}

		for (const r of spec.readouts ?? []) {
			const res = validateMathExpression(r.expr, sampleVars);
			if (!res.ok) errors.push(`Invalid readout "${r.label}" expression "${r.expr}": ${res.error}`);
		}
		for (const b of spec.bars ?? []) {
			const res = validateMathExpression(b.expr, sampleVars);
			if (!res.ok) errors.push(`Invalid bar "${b.label}" expression "${b.expr}": ${res.error}`);
		}
		for (const c of spec.callouts ?? []) {
			const res = validateMathExpression(c.whenExpr, sampleVars);
			if (!res.ok) errors.push(`Invalid callout whenExpr "${c.whenExpr}": ${res.error}`);
		}
		if (spec.plot) {
			if (!(spec.plot.xMax > spec.plot.xMin)) {
				errors.push("plot.xMax must be greater than plot.xMin.");
			}
			const xVar = spec.plot.xVar?.trim() || "x";
			const plotVars = { ...sampleVars, [xVar]: (spec.plot.xMin + spec.plot.xMax) / 2 };
			if (!spec.plot.series || spec.plot.series.length === 0) {
				errors.push("plot requires at least 1 series.");
			}
			for (const s of spec.plot.series ?? []) {
				const res = validateMathExpression(s.expr, plotVars);
				if (!res.ok) errors.push(`Invalid plot series "${s.label}" expression "${s.expr}": ${res.error}`);
			}
			for (const m of spec.plot.markers ?? []) {
				const rx = validateMathExpression(m.xExpr, sampleVars);
				if (!rx.ok) errors.push(`Invalid plot marker "${m.label}" xExpr "${m.xExpr}": ${rx.error}`);
				const mx = rx.ok ? evaluateMathExpression(m.xExpr, sampleVars) : (spec.plot.xMin + spec.plot.xMax) / 2;
				const ry = validateMathExpression(m.yExpr, { ...sampleVars, [xVar]: Number.isFinite(mx) ? mx : 0 });
				if (!ry.ok) errors.push(`Invalid plot marker "${m.label}" yExpr "${m.yExpr}": ${ry.error}`);
			}
		}
	}

	if (spec.prediction?.options && spec.prediction.options.length > 0 && spec.prediction.correctAnswer) {
		const validVals = spec.prediction.options.map((o) => o.value);
		const validLabels = spec.prediction.options.map((o) => o.label);
		if (!validVals.includes(spec.prediction.correctAnswer) && !validLabels.includes(spec.prediction.correctAnswer)) {
			errors.push(
				`prediction.correctAnswer "${spec.prediction.correctAnswer}" does not match any prediction option value (${validVals.join(", ")}).`,
			);
		}
	}

	return errors;
}

function formatSandboxCliFallback(record: SandboxRecord, payload: PublicSandboxPayload): string {
	const { spec } = record;
	const lines: string[] = [`[INTERACTIVE SANDBOX · ${spec.kind}] ${spec.title} (sandboxId: ${record.id})`];
	if (spec.subtitle) lines.push(spec.subtitle);

	if (payload.locked && spec.prediction) {
		lines.push("");
		lines.push(`PREDICTION GATE (sandbox unlocks after prediction): ${spec.prediction.prompt}`);
		if (spec.prediction.options && spec.prediction.options.length > 0) {
			spec.prediction.options.forEach((o, i) => {
				lines.push(`  ${String.fromCharCode(65 + i)}. ${o.label} (value: "${o.value}")`);
			});
		}
		lines.push("STOP HERE and wait for the learner's prediction before revealing the explanation.");
		return lines.join("\n");
	}

	if (spec.kind === "stepper" && spec.steps) {
		lines.push(`Steps (${spec.steps.length}):`);
		spec.steps.forEach((st, i) => {
			lines.push(`  ${i + 1}. ${st.title}: ${st.explanation.slice(0, 140)}`);
		});
	} else if (spec.kind === "parametric" && spec.controls) {
		const defaults: Record<string, number> = {};
		for (const c of spec.controls) defaults[c.id] = c.defaultValue;
		lines.push(
			`Controls: ${spec.controls.map((c) => `${c.label} (${c.id}=${c.defaultValue}${c.unit ?? ""}, range ${c.min}..${c.max})`).join("; ")}`,
		);
		if (spec.readouts && spec.readouts.length > 0) {
			const vals = spec.readouts.map((r) => {
				const v = evaluateMathExpression(r.expr, defaults);
				const dec = r.decimals ?? 2;
				return `${r.label}=${Number.isFinite(v) ? v.toFixed(dec) : "NaN"}${r.unit ?? ""}`;
			});
			lines.push(`Initial readouts: ${vals.join(" | ")}`);
		}
	} else if (spec.kind === "compare" && spec.cases) {
		lines.push(`Cases (${spec.cases.length}): ${spec.cases.map((c) => c.title).join(" vs ")}`);
	}

	return lines.join("\n");
}

const stepSchema = z.object({
	title: z.string().min(1),
	explanation: z.string().min(1),
	visual: z.string().optional().describe("Optional inline <svg> diagram or fenced code/markdown."),
	state: z.preprocess(healJson(), z.record(z.string(), z.string())).optional(),
});

const controlSchema = z.object({
	id: z.string().min(1).describe("Short math variable identifier, e.g. 'S', 't', 'rate'."),
	label: z.string().min(1),
	min: z.preprocess(healNumber, z.number().finite()),
	max: z.preprocess(healNumber, z.number().finite()),
	step: z.preprocess(healNumber, z.number().positive()),
	defaultValue: z.preprocess(healNumber, z.number().finite()),
	unit: z.string().optional(),
});

const readoutSchema = z.object({
	label: z.string().min(1),
	expr: z.string().min(1).describe("Safe math expression using control IDs (e.g. '100 * (1 + (19/81)*(t/S))^(-0.5)')."),
	unit: z.string().optional(),
	decimals: z.preprocess(healNumber, z.number().int().min(0).max(6)).optional(),
});

const plotSchema = z.object({
	title: z.string().optional(),
	xVar: z.string().optional().describe("Independent variable name in expressions (default 'x')."),
	xLabel: z.string().optional(),
	yLabel: z.string().optional(),
	xMin: z.preprocess(healNumber, z.number().finite()),
	xMax: z.preprocess(healNumber, z.number().finite()),
	yMin: z.preprocess(healNumber, z.number().finite()).optional(),
	yMax: z.preprocess(healNumber, z.number().finite()).optional(),
	samples: z.preprocess(healNumber, z.number().int().min(16).max(240)).optional(),
	series: z.array(
		z.object({
			label: z.string().min(1),
			expr: z.string().min(1),
			color: z.string().optional(),
			dashed: z.preprocess(healBoolean, z.boolean()).optional(),
		}),
	).min(1),
	markers: z
		.array(
			z.object({
				label: z.string().min(1),
				xExpr: z.string().min(1),
				yExpr: z.string().min(1),
				color: z.string().optional(),
			}),
		)
		.optional(),
});

const barSchema = z.object({
	label: z.string().min(1),
	expr: z.string().min(1),
	color: z.string().optional(),
	unit: z.string().optional(),
});

const calloutSchema = z.object({
	whenExpr: z.string().min(1).describe("Condition math expression (shown when !== 0), e.g. 't >= S'."),
	tone: z.preprocess(healEnum(["info", "ok", "warn", "err"]), z.enum(["info", "ok", "warn", "err"])),
	text: z.string().min(1),
});

const compareItemSchema = z.object({
	title: z.string().min(1),
	summary: z.string().min(1),
	visual: z.string().optional(),
	worksWhen: z.array(z.string().min(1)).optional(),
	breaksWhen: z.array(z.string().min(1)).optional(),
	example: z.string().optional(),
});

const predictionSchema = z.object({
	prompt: z.string().min(1).describe("Prediction question posed BEFORE unlocking interactive controls."),
	options: z
		.array(
			z.object({
				label: z.string().min(1),
				value: z.string().optional(),
			}),
		)
		.min(2)
		.optional()
		.describe("Optional multiple-choice options; omit for free-text prediction."),
	correctAnswer: z.string().optional().describe("Hidden until learner submits or skips prediction."),
	explanation: z.string().optional().describe("Hidden until learner submits or skips prediction."),
	graphNodeIds: z
		.preprocess(healJson(), z.array(z.string().min(1)))
		.optional()
		.describe("Optional knowledge-graph proposition IDs/names to update via BKT/FSRS/FIRe on prediction submit."),
});

export function registerSandboxTools(server: McpServer, ctx: McpServerContext): void {
	registerUiTool(
		server,
		"simulate",
		{
			title: "Launch Interactive Sandbox (Predict -> Simulate)",
			description:
				"Render a zero-dependency, offline interactive MCP App sandbox inside the conversation when static text is insufficient: " +
				"`stepper` (step-by-step derivation/trace/compiler rewrite with state table & SVG), " +
				"`parametric` (live range sliders + safe math readouts + reactive 2D SVG plot/bars/regime callouts), or " +
				"`compare` (side-by-side contrast with Works-when / Breaks-when boundaries). " +
				"Include optional `prediction` to enforce Predict -> Simulate (locks interactive exploration until the learner commits a prediction; end your turn immediately when `prediction` is set).",
			inputSchema: z.object({
				kind: z
					.preprocess(healEnum(["stepper", "parametric", "compare"]), z.enum(["stepper", "parametric", "compare"]))
					.describe("Sandbox interaction type: stepper, parametric, or compare."),
				title: z.string().min(1).describe("Concise title of the interactive widget."),
				subtitle: z.string().optional().describe("One-line framing or learning objective."),
				sessionId: z.string().optional().describe("Optional active LearnHarness sessionId."),
				steps: z.preprocess(healJson(), z.array(stepSchema)).optional().describe("For kind='stepper': >= 2 ordered steps."),
				controls: z.preprocess(healJson(), z.array(controlSchema)).optional().describe("For kind='parametric': slider controls."),
				readouts: z.preprocess(healJson(), z.array(readoutSchema)).optional().describe("For kind='parametric': live numeric readouts."),
				plot: z.preprocess(healJson(), plotSchema).optional().describe("For kind='parametric': reactive 2D SVG function plot."),
				bars: z.preprocess(healJson(), z.array(barSchema)).optional().describe("For kind='parametric': reactive SVG bar chart."),
				callouts: z.preprocess(healJson(), z.array(calloutSchema)).optional().describe("For kind='parametric': conditional callout banners."),
				cases: z.preprocess(healJson(), z.array(compareItemSchema)).optional().describe("For kind='compare': >= 2 contrasted concepts."),
				prediction: z
					.preprocess(healJson(), predictionSchema)
					.optional()
					.describe("Optional Predict -> Simulate gate that locks controls until the learner commits a prediction."),
			}),
			_meta: { ui: { resourceUri: UI_URIS.sandboxCard } },
		},
		async (args) => {
			let normalizedGraphNodeIds: string[] | undefined;
			if (args.prediction?.graphNodeIds && args.prediction.graphNodeIds.length > 0) {
				const { resolvedIds, unknown } = resolveGraphNodeRefs(ctx, args.prediction.graphNodeIds);
				if (unknown.length > 0) {
					return {
						isError: true,
						content: [{ type: "text", text: `Unknown prediction.graphNodeIds: ${JSON.stringify(unknown)}` }],
					};
				}
				normalizedGraphNodeIds = resolvedIds;
			}

			const normalizedPrediction = args.prediction
				? {
						prompt: args.prediction.prompt,
						...(args.prediction.options
							? {
									options: args.prediction.options.map((o) => ({
										label: o.label.trim(),
										value: o.value?.trim() || o.label.trim(),
									})),
								}
							: {}),
						...(args.prediction.correctAnswer ? { correctAnswer: args.prediction.correctAnswer.trim() } : {}),
						...(args.prediction.explanation ? { explanation: args.prediction.explanation.trim() } : {}),
						...(normalizedGraphNodeIds ? { graphNodeIds: normalizedGraphNodeIds } : {}),
					}
				: undefined;

			const spec: SandboxSpec = {
				kind: args.kind,
				title: args.title.trim(),
				...(args.subtitle?.trim() ? { subtitle: args.subtitle.trim() } : {}),
				...(args.steps ? { steps: args.steps } : {}),
				...(args.controls ? { controls: args.controls } : {}),
				...(args.readouts ? { readouts: args.readouts } : {}),
				...(args.plot ? { plot: args.plot } : {}),
				...(args.bars ? { bars: args.bars } : {}),
				...(args.callouts ? { callouts: args.callouts } : {}),
				...(args.cases ? { cases: args.cases } : {}),
				...(normalizedPrediction ? { prediction: normalizedPrediction } : {}),
			};

			const problems = validateSpec(spec);
			if (problems.length > 0) {
				return {
					isError: true,
					content: [{ type: "text", text: `Invalid sandbox specification:\n- ${problems.join("\n- ")}` }],
				};
			}

			const record: SandboxRecord = {
				id: newSandboxId(),
				...(args.sessionId ? { sessionId: args.sessionId } : {}),
				createdAt: new Date().toISOString(),
				spec,
			};
			ctx.sandboxStore.saveSandbox(record);

			const payload = buildPublicSandboxPayload(record);
			return {
				content: [{ type: "text", text: formatSandboxCliFallback(record, payload) }],
				structuredContent: payload as unknown as Record<string, unknown>,
			};
		},
	);

	server.registerTool(
		"sandbox_submit_prediction",
		{
			title: "Submit Prediction to Unlock Interactive Sandbox",
			description:
				"Record the learner's prediction (or skip) on a Predict -> Simulate sandbox, unlock interactive exploration, " +
				"reveal the committed explanation, and update BKT/FSRS/calibration if graphNodeIds were linked.",
			inputSchema: z.object({
				sandboxId: z.string().min(1),
				selectedValue: z.string().optional().describe("Selected option value for multiple-choice predictions."),
				text: z.string().optional().describe("Free-text prediction when options are omitted."),
				confidence: z.preprocess(healNumber, z.number().min(0).max(100)).optional(),
				skip: z.preprocess(healBoolean, z.boolean()).optional().describe("True to unlock the sandbox directly without predicting."),
			}),
			_meta: { ui: { visibility: ["model", "app"] } },
		},
		async ({ sandboxId, selectedValue, text, confidence, skip }) => {
			const record = ctx.sandboxStore.getSandbox(sandboxId);
			if (!record) {
				return { isError: true, content: [{ type: "text", text: `Sandbox not found: ${sandboxId}` }] };
			}
			const pred = record.spec.prediction;
			if (!pred) {
				return {
					content: [{ type: "text", text: `Sandbox ${sandboxId} has no prediction gate — already unlocked.` }],
					structuredContent: buildPublicSandboxPayload(record) as unknown as Record<string, unknown>,
				};
			}

			const now = new Date().toISOString();
			const clampedConf =
				confidence !== undefined ? Math.max(0, Math.min(100, Math.round(confidence))) : undefined;

			let selectedLabel: string | undefined;
			let correct: boolean | undefined;

			if (!skip && pred.options && pred.options.length > 0 && selectedValue) {
				const opt = pred.options.find((o) => o.value === selectedValue || o.label === selectedValue);
				selectedLabel = opt?.label ?? selectedValue;
				if (pred.correctAnswer) {
					const expectedOpt = pred.options.find(
						(o) => o.value === pred.correctAnswer || o.label === pred.correctAnswer,
					);
					const expectedVal = expectedOpt?.value ?? pred.correctAnswer;
					const actualVal = opt?.value ?? selectedValue;
					correct = actualVal === expectedVal;
				}
			}

			const calibrationSignal =
				!skip && correct !== undefined
					? classifyConfidenceSignal({ correct, confidence: clampedConf })
					: undefined;

			let cognitiveDeltas: NodeUpdateDelta[] = [];
			if (!skip && correct !== undefined && pred.graphNodeIds && pred.graphNodeIds.length > 0) {
				const derived = deriveRatingFromQuiz({ correct, confidence: clampedConf });
				const res = recordEvidenceEvents(
					ctx,
					pred.graphNodeIds.map((nid) => ({
						nodeId: nid,
						source: "quiz" as const,
						outcome: derived.outcome,
						rating: derived.rating,
						at: now,
						confidence: clampedConf,
						mode: "predict" as const,
						sessionId: record.sessionId,
						itemId: record.id,
						surfaceSummary: `${record.spec.title}: ${pred.prompt}`,
					})),
					now,
				);
				cognitiveDeltas = res.deltas;
			}

			const submission: SandboxPredictionSubmission = {
				at: now,
				...(skip ? { skipped: true } : {}),
				...(selectedValue ? { selectedValue } : {}),
				...(selectedLabel ? { selectedLabel } : {}),
				...(text?.trim() ? { text: text.trim() } : {}),
				...(clampedConf !== undefined ? { confidence: clampedConf } : {}),
				...(correct !== undefined ? { correct } : {}),
				...(calibrationSignal ? { calibrationSignal } : {}),
				...(cognitiveDeltas.length > 0 ? { cognitiveDeltas } : {}),
			};

			const updated: SandboxRecord = { ...record, submission };
			ctx.sandboxStore.saveSandbox(updated);

			const payload = buildPublicSandboxPayload(updated);
			const lines = [
				skip
					? `Prediction skipped for sandbox ${sandboxId} — interactive sandbox unlocked.`
					: `Prediction recorded for sandbox ${sandboxId}${correct !== undefined ? ` (${correct ? "correct" : "incorrect"})` : ""}${clampedConf !== undefined ? ` at ${clampedConf}% confidence` : ""}.`,
				...(pred.explanation ? [`Explanation: ${pred.explanation}`] : []),
				...(calibrationSignal?.message ? [`[Confidence Calibration] ${calibrationSignal.message}`] : []),
				...(cognitiveDeltas.length > 0 ? [formatDeltasForModel(cognitiveDeltas)] : []),
			];

			return {
				content: [{ type: "text", text: lines.join("\n") }],
				structuredContent: payload as unknown as Record<string, unknown>,
			};
		},
	);

	server.registerTool(
		"sandbox_get_item",
		{
			title: "Hydrate Interactive Sandbox State",
			description: "App-only helper to re-hydrate an interactive sandbox card without leaking hidden prediction answers.",
			inputSchema: z.object({ sandboxId: z.string().min(1) }),
			_meta: { ui: { visibility: ["app"] } },
		},
		async ({ sandboxId }) => {
			const record = ctx.sandboxStore.getSandbox(sandboxId);
			if (!record) {
				return { isError: true, content: [{ type: "text", text: `Sandbox not found: ${sandboxId}` }] };
			}
			const payload = buildPublicSandboxPayload(record);
			return {
				content: [{ type: "text", text: `Sandbox ${sandboxId} (${payload.locked ? "locked" : "unlocked"})` }],
				structuredContent: payload as unknown as Record<string, unknown>,
			};
		},
	);
}
