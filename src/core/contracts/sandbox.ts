/**
 * Interactive Predict -> Simulate sandbox contracts.
 * Pure types — browser-safe, zero store/MCP imports.
 */

import type { ConfidenceSignal, NodeUpdateDelta } from "./cognitive.ts";

export type SandboxKind = "stepper" | "parametric" | "compare";

export interface SandboxStep {
	title: string;
	explanation: string;
	/** Optional visual markup: sanitized SVG (`<svg ...>...</svg>`) or fenced code/markdown. */
	visual?: string;
	/** Optional key-value state table displayed alongside the step (e.g. variable bindings). */
	state?: Record<string, string>;
}

export interface SandboxControl {
	id: string;
	label: string;
	min: number;
	max: number;
	step: number;
	defaultValue: number;
	unit?: string;
}

export interface SandboxReadout {
	label: string;
	/** Safe math expression referencing control IDs (e.g. "(1 + (19/81)*(t/S))^(-0.5)"). */
	expr: string;
	unit?: string;
	decimals?: number;
}

export interface SandboxPlotSeries {
	label: string;
	/** Math expression in terms of xVar (default "x") and control IDs. */
	expr: string;
	color?: string;
	dashed?: boolean;
}

export interface SandboxPlotMarker {
	label: string;
	/** Math expression for marker x coordinate (using control IDs). */
	xExpr: string;
	/** Math expression for marker y coordinate (using control IDs and x). */
	yExpr: string;
	color?: string;
}

export interface SandboxPlot {
	title?: string;
	xVar?: string;
	xLabel?: string;
	yLabel?: string;
	xMin: number;
	xMax: number;
	yMin?: number;
	yMax?: number;
	samples?: number;
	series: SandboxPlotSeries[];
	markers?: SandboxPlotMarker[];
}

export interface SandboxBarItem {
	label: string;
	expr: string;
	color?: string;
	unit?: string;
}

export interface SandboxCalloutRule {
	/** Boolean/numeric math expression (truthy when !== 0). */
	whenExpr: string;
	tone: "info" | "ok" | "warn" | "err";
	text: string;
}

export interface SandboxCompareItem {
	title: string;
	summary: string;
	/** Optional visual markup (sanitized SVG or markdown/code). */
	visual?: string;
	worksWhen?: string[];
	breaksWhen?: string[];
	example?: string;
}

export interface SandboxPredictionOption {
	label: string;
	value: string;
}

export interface SandboxPredictionSpec {
	prompt: string;
	options?: SandboxPredictionOption[];
	/** Server-only hidden answer until submitted or skipped. */
	correctAnswer?: string;
	/** Server-only hidden explanation until submitted or skipped. */
	explanation?: string;
	/** Optional linked graph proposition IDs for automatic BKT/FSRS/FIRe updates. */
	graphNodeIds?: string[];
}

export interface SandboxPredictionSubmission {
	at: string;
	skipped?: boolean;
	selectedValue?: string;
	selectedLabel?: string;
	text?: string;
	confidence?: number;
	correct?: boolean;
	calibrationSignal?: ConfidenceSignal;
	cognitiveDeltas?: NodeUpdateDelta[];
}

export interface SandboxSpec {
	kind: SandboxKind;
	title: string;
	subtitle?: string;
	/** Stepper mode fields. */
	steps?: SandboxStep[];
	/** Parametric mode fields. */
	controls?: SandboxControl[];
	readouts?: SandboxReadout[];
	plot?: SandboxPlot;
	bars?: SandboxBarItem[];
	callouts?: SandboxCalloutRule[];
	/** Compare mode fields. */
	cases?: SandboxCompareItem[];
	/** Optional Predict -> Simulate gate. */
	prediction?: SandboxPredictionSpec;
}

export interface SandboxRecord {
	id: string;
	sessionId?: string;
	createdAt: string;
	spec: SandboxSpec;
	submission?: SandboxPredictionSubmission;
}

/** Client-safe sandbox payload: hides correctAnswer & explanation while locked. */
export interface PublicSandboxPayload {
	sandboxId: string;
	sessionId?: string;
	kind: SandboxKind;
	title: string;
	subtitle?: string;
	locked: boolean;
	steps?: SandboxStep[];
	controls?: SandboxControl[];
	readouts?: SandboxReadout[];
	plot?: SandboxPlot;
	bars?: SandboxBarItem[];
	callouts?: SandboxCalloutRule[];
	cases?: SandboxCompareItem[];
	prediction?: {
		prompt: string;
		options?: SandboxPredictionOption[];
		submitted: boolean;
		submission?: SandboxPredictionSubmission;
		correctAnswer?: string;
		explanation?: string;
	};
}
