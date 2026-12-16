import type { PublicSandboxPayload, SandboxPlot } from "../../core/contracts/sandbox.ts";
import { CONFIDENCE_STOPS, DEFAULT_CONFIDENCE_INDEX } from "../../core/question-core.ts";
import { evaluateMathExpression } from "../../core/sandbox-math.ts";
import { detectUiLang, stringsFor } from "./i18n.ts";
import { renderMarkdownAndMath } from "./markdown.ts";
import { BASE_CSS, createConnectedApp, escapeHtml, notifySizeChanged } from "./shared.ts";

const SERIES_COLORS = ["#2563eb", "#16a34a", "#d97706", "#dc2626", "#7c3aed", "#0891b2"];

const EXTRA_CSS = `
.sbx-gate {
  border: 1px solid var(--lh-accent);
  background: var(--lh-bg-2);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sbx-opts {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.sbx-opt {
  text-align: left;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--lh-border);
  background: var(--lh-bg);
  color: var(--lh-fg);
  cursor: pointer;
  font-size: 13.5px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.sbx-opt.selected {
  border-color: var(--lh-accent);
  background: rgba(37, 99, 235, 0.12);
  font-weight: 600;
}
.sbx-conf-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--lh-fg-muted);
}
.sbx-conf-row input[type="range"] { flex: 1; }
.sbx-preview-locked {
  opacity: 0.55;
  pointer-events: none;
  filter: grayscale(0.2);
}
.sbx-progress-track {
  height: 5px;
  border-radius: 999px;
  background: var(--lh-border);
  overflow: hidden;
}
.sbx-progress-fill {
  height: 100%;
  background: var(--lh-accent);
  transition: width 0.18s ease;
}
.sbx-dots {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}
.sbx-dot {
  border: 1px solid var(--lh-border);
  background: var(--lh-bg-2);
  color: var(--lh-fg-muted);
  border-radius: 999px;
  padding: 2px 8px;
  font-size: 11.5px;
  cursor: pointer;
}
.sbx-dot.active {
  background: var(--lh-accent);
  border-color: var(--lh-accent);
  color: var(--lh-accent-fg);
  font-weight: 600;
}
.sbx-step-box {
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sbx-visual {
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg);
  padding: 10px;
  overflow-x: auto;
}
.sbx-visual svg {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 0 auto;
}
.sbx-state-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 6px;
}
.sbx-state-cell {
  border: 1px solid var(--lh-border);
  border-radius: 6px;
  background: var(--lh-bg);
  padding: 6px 8px;
  font-size: 12px;
}
.sbx-state-cell.changed {
  border-color: var(--lh-accent);
  background: rgba(37, 99, 235, 0.08);
}
.sbx-state-cell .k {
  color: var(--lh-fg-muted);
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.sbx-state-cell .v {
  font-weight: 600;
  margin-top: 2px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  word-break: break-word;
}
.sbx-controls {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
}
.sbx-control {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sbx-control-head {
  display: flex;
  justify-content: space-between;
  font-size: 12.5px;
}
.sbx-readouts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(135px, 1fr));
  gap: 8px;
}
.sbx-kpi {
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
  padding: 8px 10px;
}
.sbx-kpi .k {
  font-size: 11px;
  color: var(--lh-fg-muted);
}
.sbx-kpi .v {
  font-size: 17px;
  font-weight: 700;
  margin-top: 2px;
  font-variant-numeric: tabular-nums;
}
.sbx-plot-box {
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg);
  padding: 8px;
}
.sbx-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 11.5px;
  color: var(--lh-fg-muted);
  margin-top: 6px;
}
.sbx-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.sbx-legend-swatch {
  width: 12px;
  height: 3px;
  border-radius: 2px;
  display: inline-block;
}
.sbx-callout {
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 13px;
  border: 1px solid var(--lh-border);
  background: var(--lh-bg-2);
}
.sbx-callout.ok { background: var(--lh-ok-bg); color: var(--lh-ok); border-color: rgba(22, 163, 74, 0.35); }
.sbx-callout.warn { background: var(--lh-warn-bg); color: var(--lh-warn); border-color: rgba(217, 119, 6, 0.35); }
.sbx-callout.err { background: var(--lh-err-bg); color: var(--lh-err); border-color: rgba(220, 38, 38, 0.35); }
.sbx-tabs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.sbx-tab {
  border: 1px solid var(--lh-border);
  background: var(--lh-bg-2);
  color: var(--lh-fg-muted);
  border-radius: 8px;
  padding: 6px 11px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.sbx-tab.active {
  background: var(--lh-accent);
  border-color: var(--lh-accent);
  color: var(--lh-accent-fg);
}
.sbx-compare-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 10px;
}
.sbx-case {
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sbx-wb-list {
  margin: 0;
  padding-left: 16px;
  font-size: 12.5px;
  line-height: 1.45;
}
.sbx-wb-ok { color: var(--lh-ok); font-weight: 600; font-size: 12px; }
.sbx-wb-err { color: var(--lh-err); font-weight: 600; font-size: 12px; }
`;

const style = document.createElement("style");
style.textContent = BASE_CSS + EXTRA_CSS;
document.head.appendChild(style);

const root = document.getElementById("root")!;
let state: PublicSandboxPayload | null = null;
let toolErrorMsg = "";
let appReady = false;
let busy = false;
let errorMsg = "";

// Prediction gate form state
let selectedPredValue = "";
let predText = "";
let confidenceIdx = DEFAULT_CONFIDENCE_INDEX;

// Stepper state
let stepIdx = 0;
let playTimer: number | null = null;

// Parametric slider state
let sliderValues: Record<string, number> = {};

// Compare state
let activeCaseIdx = 0;
let sideBySide = false;

function stopAutoPlay(): void {
	if (playTimer !== null) {
		window.clearInterval(playTimer);
		playTimer = null;
	}
}

function initValuesFromPayload(sc: PublicSandboxPayload): void {
	const next: Record<string, number> = {};
	for (const ctrl of sc.controls ?? []) {
		next[ctrl.id] = ctrl.defaultValue;
	}
	sliderValues = next;
	stepIdx = 0;
	activeCaseIdx = 0;
	selectedPredValue = "";
	predText = "";
	confidenceIdx = DEFAULT_CONFIDENCE_INDEX;
	errorMsg = "";
	stopAutoPlay();
}

function sanitizeInlineSvg(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed.toLowerCase().startsWith("<svg")) {
		return renderMarkdownAndMath(raw);
	}
	// Defensive sanitization for inline SVG: strip script/foreignObject, inline handlers, and javascript: URIs
	const cleaned = trimmed
		.replace(/<script[\s\S]*?<\/script>/gi, "")
		.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
		.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
		.replace(/javascript\s*:/gi, "");
	return cleaned;
}

function handleToolResult(result: unknown): void {
	const res = result as {
		isError?: boolean;
		content?: Array<{ type?: string; text?: string }>;
		structuredContent?: unknown;
	};
	if (res?.isError) {
		toolErrorMsg = res.content?.find((c) => c.type === "text")?.text ?? "Tool error";
		render();
		return;
	}
	const sc = res?.structuredContent as PublicSandboxPayload | undefined;
	if (!sc || !sc.sandboxId) return;
	toolErrorMsg = "";
	const isNew = state?.sandboxId !== sc.sandboxId;
	state = sc;
	if (isNew) {
		initValuesFromPayload(sc);
	}
	render();
	if (appReady && sc.locked) {
		void hydrateFromServer();
	}
}

const app = createConnectedApp("LearnHarness Interactive Sandbox", {
	onToolResult: handleToolResult,
	onReady: () => {
		appReady = true;
		if (state?.locked) void hydrateFromServer();
	},
});

async function hydrateFromServer(): Promise<void> {
	if (!appReady || !state) return;
	try {
		const res = await app.callServerTool({
			name: "sandbox_get_item",
			arguments: { sandboxId: state.sandboxId },
		});
		const sc = (res as { structuredContent?: unknown })?.structuredContent as PublicSandboxPayload | undefined;
		if (sc && sc.sandboxId === state.sandboxId && sc.locked !== state.locked) {
			state = sc;
			render();
		}
	} catch {
		// Ignore transient sync errors
	}
}

document.addEventListener("keydown", (ev) => {
	if (!state || state.locked || state.kind !== "stepper" || !state.steps) return;
	const tag = (ev.target as HTMLElement | null)?.tagName;
	if (tag === "INPUT" || tag === "TEXTAREA") return;
	if (ev.key === "ArrowLeft" && stepIdx > 0) {
		ev.preventDefault();
		stopAutoPlay();
		stepIdx -= 1;
		render();
	} else if (ev.key === "ArrowRight" && stepIdx < state.steps.length - 1) {
		ev.preventDefault();
		stopAutoPlay();
		stepIdx += 1;
		render();
	}
});

function formatNum(v: number, decimals = 2): string {
	if (!Number.isFinite(v)) return "—";
	if (Math.abs(v) >= 10000 || (Math.abs(v) > 0 && Math.abs(v) < 0.001)) {
		return v.toExponential(2);
	}
	return Number(v.toFixed(decimals)).toString();
}

function renderPlotSvg(plot: SandboxPlot, vars: Record<string, number>): string {
	const W = 540;
	const H = 230;
	const padL = 46;
	const padR = 16;
	const padT = 18;
	const padB = 32;
	const plotW = W - padL - padR;
	const plotH = H - padT - padB;
	const xVar = plot.xVar?.trim() || "x";
	const samples = Math.max(24, Math.min(240, plot.samples ?? 90));

	const sampled: Array<{ label: string; color: string; dashed: boolean; pts: Array<{ x: number; y: number }> }> = [];
	let autoMinY = Number.POSITIVE_INFINITY;
	let autoMaxY = Number.NEGATIVE_INFINITY;

	plot.series.forEach((s, idx) => {
		const pts: Array<{ x: number; y: number }> = [];
		for (let i = 0; i <= samples; i++) {
			const x = plot.xMin + ((plot.xMax - plot.xMin) * i) / samples;
			let y = Number.NaN;
			try {
				y = evaluateMathExpression(s.expr, { ...vars, [xVar]: x });
			} catch {
				y = Number.NaN;
			}
			if (Number.isFinite(y)) {
				pts.push({ x, y });
				if (y < autoMinY) autoMinY = y;
				if (y > autoMaxY) autoMaxY = y;
			} else {
				pts.push({ x, y: Number.NaN });
			}
		}
		sampled.push({
			label: s.label,
			color: s.color || SERIES_COLORS[idx % SERIES_COLORS.length]!,
			dashed: Boolean(s.dashed),
			pts,
		});
	});

	let yMin = plot.yMin ?? (Number.isFinite(autoMinY) ? autoMinY : 0);
	let yMax = plot.yMax ?? (Number.isFinite(autoMaxY) ? autoMaxY : 1);
	if (Math.abs(yMax - yMin) < 1e-6) {
		yMin -= 1;
		yMax += 1;
	} else if (plot.yMin === undefined || plot.yMax === undefined) {
		const margin = (yMax - yMin) * 0.08;
		if (plot.yMin === undefined) yMin -= margin;
		if (plot.yMax === undefined) yMax += margin;
	}

	const sx = (x: number) => padL + ((x - plot.xMin) / (plot.xMax - plot.xMin)) * plotW;
	const sy = (y: number) => padT + (1 - (y - yMin) / (yMax - yMin)) * plotH;

	// Gridlines (4 horizontal, 4 vertical)
	const gridLines: string[] = [];
	for (let i = 0; i <= 4; i++) {
		const yVal = yMin + ((yMax - yMin) * i) / 4;
		const py = sy(yVal);
		gridLines.push(
			`<line x1="${padL}" y1="${py.toFixed(1)}" x2="${W - padR}" y2="${py.toFixed(1)}" stroke="var(--lh-border)" stroke-width="1" stroke-dasharray="3 3" />`,
		);
		gridLines.push(
			`<text x="${padL - 6}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" fill="var(--lh-fg-muted)" font-size="10">${escapeHtml(formatNum(yVal, 2))}</text>`,
		);

		const xVal = plot.xMin + ((plot.xMax - plot.xMin) * i) / 4;
		const px = sx(xVal);
		gridLines.push(
			`<line x1="${px.toFixed(1)}" y1="${padT}" x2="${px.toFixed(1)}" y2="${H - padB}" stroke="var(--lh-border)" stroke-width="1" stroke-dasharray="3 3" />`,
		);
		gridLines.push(
			`<text x="${px.toFixed(1)}" y="${H - padB + 14}" text-anchor="middle" fill="var(--lh-fg-muted)" font-size="10">${escapeHtml(formatNum(xVal, 2))}</text>`,
		);
	}

	// Zero axes when inside range
	let zeroAxes = "";
	if (yMin < 0 && yMax > 0) {
		const y0 = sy(0);
		zeroAxes += `<line x1="${padL}" y1="${y0.toFixed(1)}" x2="${W - padR}" y2="${y0.toFixed(1)}" stroke="var(--lh-fg-muted)" stroke-width="1.2" opacity="0.6" />`;
	}
	if (plot.xMin < 0 && plot.xMax > 0) {
		const x0 = sx(0);
		zeroAxes += `<line x1="${x0.toFixed(1)}" y1="${padT}" x2="${x0.toFixed(1)}" y2="${H - padB}" stroke="var(--lh-fg-muted)" stroke-width="1.2" opacity="0.6" />`;
	}

	const pathsSvg = sampled
		.map((s) => {
			let d = "";
			let penDown = false;
			for (const pt of s.pts) {
				if (!Number.isFinite(pt.y)) {
					penDown = false;
					continue;
				}
				const clampedY = Math.max(yMin - (yMax - yMin), Math.min(yMax + (yMax - yMin), pt.y));
				const px = sx(pt.x).toFixed(1);
				const py = sy(clampedY).toFixed(1);
				d += `${penDown ? "L" : "M"}${px},${py} `;
				penDown = true;
			}
			return `<path d="${d.trim()}" fill="none" stroke="${escapeHtml(s.color)}" stroke-width="2.4" ${s.dashed ? 'stroke-dasharray="6 4"' : ""} />`;
		})
		.join("");

	const markersSvg = (plot.markers ?? [])
		.map((m, idx) => {
			try {
				const mx = evaluateMathExpression(m.xExpr, vars);
				const my = evaluateMathExpression(m.yExpr, { ...vars, [xVar]: mx });
				if (!Number.isFinite(mx) || !Number.isFinite(my)) return "";
				if (mx < plot.xMin || mx > plot.xMax) return "";
				const px = sx(mx);
				const py = Math.max(padT, Math.min(H - padB, sy(my)));
				const color = m.color || SERIES_COLORS[(idx + 2) % SERIES_COLORS.length]!;
				return `<g>
          <line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${px.toFixed(1)}" y2="${H - padB}" stroke="${escapeHtml(color)}" stroke-width="1.2" stroke-dasharray="3 2" opacity="0.7" />
          <circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4.5" fill="${escapeHtml(color)}" stroke="var(--lh-bg)" stroke-width="1.5" />
          <text x="${Math.min(W - padR - 4, px + 7).toFixed(1)}" y="${Math.max(padT + 10, py - 6).toFixed(1)}" fill="${escapeHtml(color)}" font-size="10.5" font-weight="600">${escapeHtml(m.label)} (${escapeHtml(formatNum(my, 2))})</text>
        </g>`;
			} catch {
				return "";
			}
		})
		.join("");

	const legendHtml = sampled
		.map(
			(s) =>
				`<span class="sbx-legend-item"><span class="sbx-legend-swatch" style="background:${escapeHtml(s.color)}"></span>${escapeHtml(s.label)}</span>`,
		)
		.join("");

	return `<div class="sbx-plot-box">
    ${plot.title ? `<div class="lh-label" style="margin-bottom:4px">${escapeHtml(plot.title)}</div>` : ""}
    <svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;max-height:240px" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <clipPath id="sbx-plot-clip"><rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" /></clipPath>
      </defs>
      ${gridLines.join("")}
      ${zeroAxes}
      <g clip-path="url(#sbx-plot-clip)">${pathsSvg}</g>
      ${markersSvg}
      ${plot.xLabel ? `<text x="${padL + plotW / 2}" y="${H - 4}" text-anchor="middle" fill="var(--lh-fg-muted)" font-size="10.5">${escapeHtml(plot.xLabel)}</text>` : ""}
      ${plot.yLabel ? `<text x="12" y="${padT + plotH / 2}" text-anchor="middle" fill="var(--lh-fg-muted)" font-size="10.5" transform="rotate(-90 12 ${padT + plotH / 2})">${escapeHtml(plot.yLabel)}</text>` : ""}
    </svg>
    <div class="sbx-legend">${legendHtml}</div>
  </div>`;
}

function renderBarsHtml(bars: NonNullable<PublicSandboxPayload["bars"]>, vars: Record<string, number>): string {
	const items = bars.map((b, idx) => {
		let val = Number.NaN;
		try {
			val = evaluateMathExpression(b.expr, vars);
		} catch {
			val = Number.NaN;
		}
		return {
			label: b.label,
			val,
			color: b.color || SERIES_COLORS[idx % SERIES_COLORS.length]!,
			unit: b.unit ?? "",
		};
	});
	const maxAbs = Math.max(1e-6, ...items.map((it) => (Number.isFinite(it.val) ? Math.abs(it.val) : 0)));

	return `<div class="sbx-plot-box" style="display:flex;flex-direction:column;gap:8px">
    ${items
			.map((it) => {
				const pct = Number.isFinite(it.val) ? Math.max(2, Math.min(100, (Math.abs(it.val) / maxAbs) * 100)) : 0;
				return `<div>
          <div class="lh-between" style="font-size:12.5px;margin-bottom:3px">
            <span>${escapeHtml(it.label)}</span>
            <strong>${escapeHtml(formatNum(it.val, 2))}${escapeHtml(it.unit)}</strong>
          </div>
          <div class="sbx-progress-track" style="height:8px">
            <div style="height:100%;width:${pct.toFixed(1)}%;background:${escapeHtml(it.color)};border-radius:999px;transition:width 0.08s linear"></div>
          </div>
        </div>`;
			})
			.join("")}
  </div>`;
}

function renderParametricVizHtml(s: PublicSandboxPayload): string {
	const parts: string[] = [];
	if (s.readouts && s.readouts.length > 0) {
		parts.push(`<div class="sbx-readouts">
      ${s.readouts
				.map((r) => {
					let val = Number.NaN;
					try {
						val = evaluateMathExpression(r.expr, sliderValues);
					} catch {
						val = Number.NaN;
					}
					return `<div class="sbx-kpi">
            <div class="k">${escapeHtml(r.label)}</div>
            <div class="v">${escapeHtml(formatNum(val, r.decimals ?? 2))}${r.unit ? `<span style="font-size:12px;font-weight:500;color:var(--lh-fg-muted)"> ${escapeHtml(r.unit)}</span>` : ""}</div>
          </div>`;
				})
				.join("")}
    </div>`);
	}

	if (s.plot) {
		parts.push(renderPlotSvg(s.plot, sliderValues));
	}

	if (s.bars && s.bars.length > 0) {
		parts.push(renderBarsHtml(s.bars, sliderValues));
	}

	if (s.callouts && s.callouts.length > 0) {
		for (const c of s.callouts) {
			try {
				const active = evaluateMathExpression(c.whenExpr, sliderValues);
				if (Number.isFinite(active) && active !== 0) {
					parts.push(`<div class="sbx-callout ${escapeHtml(c.tone)}">${renderMarkdownAndMath(c.text)}</div>`);
				}
			} catch {
				// Skip invalid callout expression
			}
		}
	}

	return parts.join("");
}

function renderBodyHtml(s: PublicSandboxPayload, lang: ReturnType<typeof detectUiLang>): string {
	const t = stringsFor(lang);

	if (s.kind === "stepper" && s.steps && s.steps.length > 0) {
		const idx = Math.max(0, Math.min(s.steps.length - 1, stepIdx));
		const cur = s.steps[idx]!;
		const prev = idx > 0 ? s.steps[idx - 1] : undefined;
		const pct = ((idx + 1) / s.steps.length) * 100;

		const stateHtml =
			cur.state && Object.keys(cur.state).length > 0
				? `<div>
            <span class="lh-label">${escapeHtml(t.stateVarsLabel)}</span>
            <div class="sbx-state-grid">
              ${Object.entries(cur.state)
								.map(([k, v]) => {
									const changed = prev?.state ? prev.state[k] !== v : false;
									return `<div class="sbx-state-cell ${changed ? "changed" : ""}"><div class="k">${escapeHtml(k)}</div><div class="v">${escapeHtml(v)}</div></div>`;
								})
								.join("")}
            </div>
          </div>`
				: "";

		return `
      <div class="sbx-progress-track"><div class="sbx-progress-fill" style="width:${pct.toFixed(1)}%"></div></div>
      <div class="lh-between">
        <div class="sbx-dots">
          ${s.steps
						.map(
							(st, i) =>
								`<button class="sbx-dot ${i === idx ? "active" : ""}" data-step="${i}" title="${escapeHtml(st.title)}">${i + 1}</button>`,
						)
						.join("")}
        </div>
        <span class="lh-muted" style="font-size:12px">${escapeHtml(t.stepOf(idx + 1, s.steps.length))}</span>
      </div>
      <div class="sbx-step-box">
        <h4 class="lh-title">${escapeHtml(cur.title)}</h4>
        ${renderMarkdownAndMath(cur.explanation)}
        ${cur.visual ? `<div class="sbx-visual">${sanitizeInlineSvg(cur.visual)}</div>` : ""}
        ${stateHtml}
      </div>
      <div class="lh-between">
        <button id="sbx-prev" class="lh-btn sm" ${idx === 0 ? "disabled" : ""}>${escapeHtml(t.prevStep)}</button>
        <div class="lh-row">
          <button id="sbx-play" class="lh-btn sm">${escapeHtml(playTimer !== null ? t.pauseSteps : t.playSteps)}</button>
          <button id="sbx-next" class="lh-btn sm primary" ${idx >= s.steps.length - 1 ? "disabled" : ""}>${escapeHtml(t.nextStep)}</button>
        </div>
      </div>`;
	}

	if (s.kind === "parametric" && s.controls) {
		return `
      <div class="sbx-controls">
        ${s.controls
					.map((c) => {
						const curVal = sliderValues[c.id] ?? c.defaultValue;
						return `<div class="sbx-control">
              <div class="sbx-control-head">
                <label for="sbx-ctrl-${escapeHtml(c.id)}">${escapeHtml(c.label)}</label>
                <strong><span id="sbx-val-${escapeHtml(c.id)}">${escapeHtml(formatNum(curVal, 3))}</span>${escapeHtml(c.unit ?? "")}</strong>
              </div>
              <input id="sbx-ctrl-${escapeHtml(c.id)}" class="sbx-slider" data-ctrl="${escapeHtml(c.id)}" type="range"
                min="${c.min}" max="${c.max}" step="${c.step}" value="${curVal}">
            </div>`;
					})
					.join("")}
      </div>
      <div class="lh-row" style="justify-content:flex-end">
        <button id="sbx-reset" class="lh-btn sm">${escapeHtml(t.resetDefaults)}</button>
      </div>
      <div id="sbx-viz" style="display:flex;flex-direction:column;gap:10px">${renderParametricVizHtml(s)}</div>`;
	}

	if (s.kind === "compare" && s.cases && s.cases.length > 0) {
		const renderOneCase = (c: NonNullable<PublicSandboxPayload["cases"]>[number]) => `
      <div class="sbx-case">
        <h4 class="lh-title">${escapeHtml(c.title)}</h4>
        ${renderMarkdownAndMath(c.summary)}
        ${c.visual ? `<div class="sbx-visual">${sanitizeInlineSvg(c.visual)}</div>` : ""}
        ${
					c.worksWhen && c.worksWhen.length > 0
						? `<div><div class="sbx-wb-ok">✓ ${escapeHtml(t.worksWhenLabel)}</div><ul class="sbx-wb-list">${c.worksWhen.map((w) => `<li>${renderMarkdownAndMath(w)}</li>`).join("")}</ul></div>`
						: ""
				}
        ${
					c.breaksWhen && c.breaksWhen.length > 0
						? `<div><div class="sbx-wb-err">✗ ${escapeHtml(t.breaksWhenLabel)}</div><ul class="sbx-wb-list">${c.breaksWhen.map((w) => `<li>${renderMarkdownAndMath(w)}</li>`).join("")}</ul></div>`
						: ""
				}
        ${
					c.example
						? `<div><span class="lh-label">${escapeHtml(t.exampleLabel)}</span>${renderMarkdownAndMath(c.example)}</div>`
						: ""
				}
      </div>`;

		const idx = Math.max(0, Math.min(s.cases.length - 1, activeCaseIdx));
		return `
      <div class="lh-between">
        <div class="sbx-tabs">
          ${
						sideBySide
							? ""
							: s.cases
									.map(
										(c, i) =>
											`<button class="sbx-tab ${i === idx ? "active" : ""}" data-case="${i}">${escapeHtml(c.title)}</button>`,
									)
									.join("")
					}
        </div>
        <button id="sbx-toggle-sbs" class="lh-btn sm">${escapeHtml(sideBySide ? t.singleFocus : t.sideBySide)}</button>
      </div>
      ${
				sideBySide
					? `<div class="sbx-compare-grid">${s.cases.map(renderOneCase).join("")}</div>`
					: renderOneCase(s.cases[idx]!)
			}`;
	}

	return "";
}

async function submitPrediction(skip: boolean): Promise<void> {
	if (!state || !state.prediction || busy) return;
	const lang = detectUiLang(`${state.title} ${state.prediction.prompt}`);
	const t = stringsFor(lang);
	const hasOptions = Boolean(state.prediction.options && state.prediction.options.length > 0);

	if (!skip) {
		if (hasOptions && !selectedPredValue) {
			errorMsg = t.errNeedPrediction;
			render();
			return;
		}
		if (!hasOptions && !predText.trim()) {
			errorMsg = t.errNeedPrediction;
			render();
			return;
		}
	}

	const confPct = skip ? undefined : (CONFIDENCE_STOPS[confidenceIdx] ?? 50);
	busy = true;
	errorMsg = "";
	render();
	try {
		const res = await app.callServerTool({
			name: "sandbox_submit_prediction",
			arguments: {
				sandboxId: state.sandboxId,
				...(skip
					? { skip: true }
					: hasOptions
						? { selectedValue: selectedPredValue, confidence: confPct }
						: { text: predText.trim(), confidence: confPct }),
			},
		});
		const sc = (res as { structuredContent?: unknown })?.structuredContent as PublicSandboxPayload | undefined;
		if (sc) {
			state = sc;
			if (!skip && sc.prediction?.submission) {
				const sub = sc.prediction.submission;
				const choiceText = sub.selectedLabel ?? sub.text ?? "";
				if (choiceText) {
					await app.sendMessage({
						role: "user",
						content: [{ type: "text", text: t.sandboxPredMessage(choiceText, sub.confidence, sub.correct) }],
					});
				}
			}
		}
	} catch (err) {
		errorMsg = err instanceof Error ? err.message : String(err);
	} finally {
		busy = false;
		render();
	}
}

function render(): void {
	if (toolErrorMsg) {
		root.innerHTML = `<div class="lh-card"><div class="lh-badge err">${escapeHtml(toolErrorMsg)}</div></div>`;
		notifySizeChanged(app);
		return;
	}
	if (!state) {
		const t = stringsFor(detectUiLang());
		root.innerHTML = `<div class="lh-card"><div class="lh-muted">${escapeHtml(t.waitingSandbox)}</div></div>`;
		notifySizeChanged(app);
		return;
	}

	const s = state;
	const lang = detectUiLang(`${s.title} ${s.subtitle ?? ""} ${s.prediction?.prompt ?? ""}`);
	const t = stringsFor(lang);

	let predictionSection = "";
	if (s.prediction && s.locked) {
		const opts = s.prediction.options ?? [];
		const confPct = CONFIDENCE_STOPS[confidenceIdx] ?? 50;
		predictionSection = `
      <div class="sbx-gate">
        <div class="lh-between">
          <span class="lh-badge accent">${escapeHtml(t.predictionGateTitle)}</span>
          <span class="lh-muted" style="font-size:11.5px">${escapeHtml(t.predictionLockedHint)}</span>
        </div>
        ${renderMarkdownAndMath(s.prediction.prompt)}
        ${
					opts.length > 0
						? `<div class="sbx-opts">
                ${opts
									.map(
										(o, i) =>
											`<button class="sbx-opt ${selectedPredValue === o.value ? "selected" : ""}" data-pval="${escapeHtml(o.value)}">
                        <span class="lh-badge">${String.fromCharCode(65 + i)}</span>
                        <span>${renderMarkdownAndMath(o.label)}</span>
                      </button>`,
									)
									.join("")}
              </div>`
						: `<textarea id="sbx-pred-text" class="lh-textarea" placeholder="${escapeHtml(t.predictionPlaceholder)}">${escapeHtml(predText)}</textarea>`
				}
        <div class="sbx-conf-row">
          <span>${escapeHtml(t.confidenceLabel)}: <strong id="sbx-conf-val">${confPct}%</strong> (<span id="sbx-conf-hint">${escapeHtml(t.confidenceHint(confPct))}</span>)</span>
          <input id="sbx-conf" type="range" min="0" max="${CONFIDENCE_STOPS.length - 1}" step="1" value="${confidenceIdx}">
        </div>
        ${errorMsg ? `<div class="lh-badge err">${escapeHtml(errorMsg)}</div>` : ""}
        <div class="lh-between">
          <button id="sbx-skip-pred" class="lh-btn sm" ${busy ? "disabled" : ""}>${escapeHtml(t.skipPrediction)}</button>
          <button id="sbx-submit-pred" class="lh-btn primary" ${busy ? "disabled" : ""}>${escapeHtml(busy ? t.submitting : t.unlockSandbox)}</button>
        </div>
      </div>`;
	} else if (s.prediction && s.prediction.submitted) {
		const sub = s.prediction.submission;
		const badge =
			sub?.skipped
				? `<span class="lh-badge">${escapeHtml(t.statusSkipped)}</span>`
				: sub?.correct === true
					? `<span class="lh-badge ok">${escapeHtml(t.statusCorrect)}</span>`
					: sub?.correct === false
						? `<span class="lh-badge err">${escapeHtml(t.statusIncorrect)}</span>`
						: `<span class="lh-badge accent">${escapeHtml(t.statusSubmitted)}</span>`;
		const deltas = sub?.cognitiveDeltas ?? [];
		const cogHtml =
			deltas.length > 0
				? `<div class="lh-muted" style="font-size:12px">${deltas
						.map((d) => `${escapeHtml(d.name)}: BKT ${Math.round(d.masteryBefore * 100)}% → ${Math.round(d.masteryAfter * 100)}%`)
						.join(" · ")}</div>`
				: "";
		predictionSection = `
      <div class="sbx-callout ${sub?.correct === true ? "ok" : sub?.correct === false ? "err" : "info"}">
        <div class="lh-row" style="margin-bottom:4px">
          ${badge}
          ${sub?.selectedLabel ? `<span><strong>${escapeHtml(sub.selectedLabel)}</strong></span>` : sub?.text ? `<span>${escapeHtml(sub.text)}</span>` : ""}
          ${sub?.confidence !== undefined ? `<span class="lh-muted">(${sub.confidence}%)</span>` : ""}
        </div>
        ${s.prediction.explanation ? renderMarkdownAndMath(s.prediction.explanation) : ""}
        ${cogHtml}
      </div>`;
	}

	const bodyHtml = renderBodyHtml(s, lang);

	root.innerHTML = `
    <div class="lh-card">
      <div class="lh-between">
        <div>
          <h3 class="lh-title">${escapeHtml(s.title)}</h3>
          ${s.subtitle ? `<div class="lh-muted">${escapeHtml(s.subtitle)}</div>` : ""}
        </div>
        <span class="lh-badge accent">${escapeHtml(t.sandboxBadge(s.kind))}</span>
      </div>
      ${predictionSection}
      <div class="${s.locked ? "sbx-preview-locked" : ""}" style="display:flex;flex-direction:column;gap:10px">
        ${bodyHtml}
      </div>
    </div>`;

	// Wire prediction gate controls
	if (s.locked && s.prediction) {
		root.querySelectorAll<HTMLButtonElement>(".sbx-opt").forEach((btn) => {
			btn.onclick = () => {
				selectedPredValue = btn.dataset.pval ?? "";
				render();
			};
		});
		const txt = document.getElementById("sbx-pred-text") as HTMLTextAreaElement | null;
		if (txt) {
			txt.oninput = () => {
				predText = txt.value;
			};
		}
		const conf = document.getElementById("sbx-conf") as HTMLInputElement | null;
		if (conf) {
			conf.oninput = () => {
				confidenceIdx = Number(conf.value);
				const pct = CONFIDENCE_STOPS[confidenceIdx] ?? 50;
				const vEl = document.getElementById("sbx-conf-val");
				const hEl = document.getElementById("sbx-conf-hint");
				if (vEl) vEl.textContent = `${pct}%`;
				if (hEl) hEl.textContent = t.confidenceHint(pct);
			};
		}
		document.getElementById("sbx-submit-pred")?.addEventListener("click", () => void submitPrediction(false));
		document.getElementById("sbx-skip-pred")?.addEventListener("click", () => void submitPrediction(true));
	}

	// Wire unlocked interactive controls
	if (!s.locked) {
		if (s.kind === "stepper" && s.steps) {
			root.querySelectorAll<HTMLButtonElement>(".sbx-dot").forEach((btn) => {
				btn.onclick = () => {
					stopAutoPlay();
					stepIdx = Number(btn.dataset.step ?? 0);
					render();
				};
			});
			document.getElementById("sbx-prev")?.addEventListener("click", () => {
				stopAutoPlay();
				if (stepIdx > 0) {
					stepIdx -= 1;
					render();
				}
			});
			document.getElementById("sbx-next")?.addEventListener("click", () => {
				stopAutoPlay();
				if (stepIdx < s.steps!.length - 1) {
					stepIdx += 1;
					render();
				}
			});
			document.getElementById("sbx-play")?.addEventListener("click", () => {
				if (playTimer !== null) {
					stopAutoPlay();
					render();
					return;
				}
				if (stepIdx >= s.steps!.length - 1) stepIdx = 0;
				playTimer = window.setInterval(() => {
					if (!state?.steps) {
						stopAutoPlay();
						return;
					}
					if (stepIdx < state.steps.length - 1) {
						stepIdx += 1;
						render();
					} else {
						stopAutoPlay();
						render();
					}
				}, 1800);
				render();
			});
		} else if (s.kind === "parametric" && s.controls) {
			root.querySelectorAll<HTMLInputElement>(".sbx-slider").forEach((inp) => {
				inp.oninput = () => {
					const cid = inp.dataset.ctrl!;
					const val = Number(inp.value);
					sliderValues[cid] = val;
					const valEl = document.getElementById(`sbx-val-${cid}`);
					if (valEl) valEl.textContent = formatNum(val, 3);
					const vizEl = document.getElementById("sbx-viz");
					if (vizEl && state) {
						vizEl.innerHTML = renderParametricVizHtml(state);
						notifySizeChanged(app);
					}
				};
			});
			document.getElementById("sbx-reset")?.addEventListener("click", () => {
				for (const c of s.controls!) sliderValues[c.id] = c.defaultValue;
				render();
			});
		} else if (s.kind === "compare") {
			root.querySelectorAll<HTMLButtonElement>(".sbx-tab").forEach((btn) => {
				btn.onclick = () => {
					activeCaseIdx = Number(btn.dataset.case ?? 0);
					render();
				};
			});
			document.getElementById("sbx-toggle-sbs")?.addEventListener("click", () => {
				sideBySide = !sideBySide;
				render();
			});
		}
	}

	notifySizeChanged(app);
}

render();
