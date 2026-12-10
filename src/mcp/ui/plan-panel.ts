import { detectUiLang, stringsFor } from "./i18n.ts";
import { BASE_CSS, createConnectedApp, escapeHtml, notifySizeChanged } from "./shared.ts";

interface PlanNodeItem {
	id: string;
	title: string;
	status?: "visited" | "current" | "upcoming";
}

interface PlanEdgeItem {
	from: string;
	to: string;
}

interface CoverageSummary {
	coveredSteps: number;
	uncoveredSteps: number;
	uncoveredTokens: number;
	shouldExtractMilestone: boolean;
}

interface PlanPayload {
	sessionId?: string;
	title?: string;
	tree?: {
		nodes: PlanNodeItem[];
		edges: PlanEdgeItem[];
		version: number;
	};
	nodes?: PlanNodeItem[];
	current?: string | null;
	visited?: string[];
	answeredCount?: number;
	nodeQuestionCounts?: Record<string, number>;
	coverage?: CoverageSummary;
}

const EXTRA_CSS = `
.lh-dag-wrap {
  width: 100%;
  height: 360px;
  overflow: hidden;
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
  position: relative;
  user-select: none;
  cursor: grab;
}
.lh-dag-wrap.panning { cursor: grabbing; }
.lh-dag-controls {
  position: absolute;
  top: 8px;
  right: 8px;
  display: flex;
  gap: 4px;
  z-index: 2;
}
.lh-legend { display: flex; gap: 10px; font-size: 12px; color: var(--lh-fg-muted); flex-wrap: wrap; }
.lh-dot { width: 9px; height: 9px; border-radius: 999px; display: inline-block; margin-right: 4px; }
.lh-node-inspector {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--lh-border);
  background: var(--lh-bg-2);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
`;

const style = document.createElement("style");
style.textContent = BASE_CSS + EXTRA_CSS;
document.head.appendChild(style);

const root = document.getElementById("root")!;
let currentPlan: PlanPayload | null = null;
let lastHash = "";
let statusMessage = "";
let selectedNodeId: string | null = null;
let appReady = false;
let polling = false;
let pollCount = 0;

// Pan/zoom viewport state
let vbX = 0;
let vbY = 0;
let vbW = 420;
let vbH = 300;
let baseW = 420;
let baseH = 300;
let hasInitializedView = false;

function computeStateHash(p: PlanPayload | null): string {
	if (!p) return "";
	const nodes = p.nodes ?? p.tree?.nodes ?? [];
	const visited = p.visited ?? nodes.filter((n) => n.status === "visited").map((n) => n.id);
	return [
		p.sessionId ?? "",
		p.tree?.version ?? 0,
		p.current ?? "",
		visited.join(","),
		p.answeredCount ?? 0,
		p.coverage?.uncoveredSteps ?? -1,
		p.coverage?.coveredSteps ?? -1,
		nodes.map((n) => `${n.id}:${n.status ?? ""}`).join("|"),
	].join("#");
}

function handleToolResult(result: unknown): void {
	const sc = (result as { structuredContent?: unknown })?.structuredContent as Record<string, unknown> | undefined;
	if (!sc) return;
	let next: PlanPayload | null = null;
	if (sc.tree && typeof sc.tree === "object") {
		next = sc as unknown as PlanPayload;
	} else if (sc.plan && typeof sc.plan === "object") {
		const p = sc.plan as {
			version: number;
			current?: string | null;
			visited?: string[];
			nodes: PlanNodeItem[];
			edges: PlanEdgeItem[];
		};
		next = {
			sessionId: sc.sessionId as string | undefined,
			title: sc.title as string | undefined,
			tree: { version: p.version, nodes: p.nodes, edges: p.edges },
			nodes: p.nodes,
			current: p.current,
			visited: p.visited,
			answeredCount: sc.answeredCount as number | undefined,
			nodeQuestionCounts: sc.nodeQuestionCounts as Record<string, number> | undefined,
			coverage: sc.coverage as CoverageSummary | undefined,
		};
	}
	if (!next) return;
	const changedSession = currentPlan?.sessionId !== next.sessionId;
	const nextHash = computeStateHash(next);
	if (nextHash !== lastHash) {
		currentPlan = next;
		lastHash = nextHash;
		statusMessage = "";
		if (changedSession) hasInitializedView = false;
		render();
	}
}

const app = createConnectedApp("LearnHarness Lesson Plan", {
	onToolResult: handleToolResult,
	onReady: () => {
		appReady = true;
		void pollSession(true);
		startAutoPoll();
	},
});

function startAutoPoll(): void {
	window.setInterval(() => {
		if (document.visibilityState === "visible") {
			void pollSession(false);
		}
	}, 2500);

	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "visible") {
			void pollSession(false);
		}
	});
	window.addEventListener("focus", () => {
		void pollSession(false);
	});
}

async function pollSession(forceCheckLatest: boolean): Promise<void> {
	if (!appReady || polling) return;
	polling = true;
	pollCount += 1;
	try {
		// Every 4th tick or when no session yet, check if a newer teaching session exists
		let targetSessionId = currentPlan?.sessionId;
		if (!targetSessionId || forceCheckLatest || pollCount % 4 === 0) {
			const listRes = await app.callServerTool({
				name: "session_list",
				arguments: { kind: "teaching", limit: 1 },
			});
			const listSc = (listRes as { structuredContent?: unknown })?.structuredContent as {
				sessions?: Array<{ id: string }>;
			} | undefined;
			const latestId = listSc?.sessions?.[0]?.id;
			if (latestId) targetSessionId = latestId;
		}

		if (!targetSessionId) {
			const lang = detectUiLang();
			const nextMsg = stringsFor(lang).noActivePlan;
			if (statusMessage !== nextMsg) {
				statusMessage = nextMsg;
				render();
			}
			return;
		}

		const res = await app.callServerTool({
			name: "session_status",
			arguments: { sessionId: targetSessionId },
		});
		const sc = (res as { structuredContent?: unknown })?.structuredContent as {
			sessionId?: string;
			title?: string;
			answeredCount?: number;
			nodeQuestionCounts?: Record<string, number>;
			coverage?: CoverageSummary;
			plan?: {
				version: number;
				current: string | null;
				visited?: string[];
				nodes: PlanNodeItem[];
				edges: PlanEdgeItem[];
			};
		} | undefined;

		if (sc?.plan) {
			const next: PlanPayload = {
				sessionId: sc.sessionId,
				title: sc.title,
				tree: { version: sc.plan.version, nodes: sc.plan.nodes, edges: sc.plan.edges },
				nodes: sc.plan.nodes,
				current: sc.plan.current,
				visited: sc.plan.visited,
				answeredCount: sc.answeredCount,
				nodeQuestionCounts: sc.nodeQuestionCounts,
				coverage: sc.coverage,
			};
			const nextHash = computeStateHash(next);
			if (nextHash !== lastHash) {
				const sessionChanged = currentPlan?.sessionId !== next.sessionId;
				currentPlan = next;
				lastHash = nextHash;
				statusMessage = "";
				if (sessionChanged) hasInitializedView = false;
				render();
			}
		} else if (!currentPlan?.tree) {
			const lang = detectUiLang(sc?.title);
			const nextMsg = stringsFor(lang).noActivePlan;
			if (statusMessage !== nextMsg) {
				statusMessage = nextMsg;
				render();
			}
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		if (statusMessage !== msg) {
			statusMessage = msg;
			render();
		}
	} finally {
		polling = false;
	}
}

function wrapTitle(title: string, maxCharsPerLine = 24, maxLines = 3): string[] {
	const words = title.trim().split(/\s+/);
	const lines: string[] = [];
	let current = "";
	for (const word of words) {
		const candidate = current ? `${current} ${word}` : word;
		if (candidate.length <= maxCharsPerLine) {
			current = candidate;
		} else {
			if (current) lines.push(current);
			current = word.length > maxCharsPerLine ? `${word.slice(0, maxCharsPerLine - 1)}…` : word;
			if (lines.length === maxLines - 1) break;
		}
	}
	if (current && lines.length < maxLines) {
		lines.push(current);
	}
	const joined = lines.join(" ");
	if (joined.length < title.trim().length && lines.length > 0) {
		const last = lines[lines.length - 1]!;
		lines[lines.length - 1] = last.endsWith("…")
			? last
			: `${last.slice(0, Math.max(1, maxCharsPerLine - 1))}…`;
	}
	return lines.length > 0 ? lines : [title];
}

function renderDagSvg(nodes: PlanNodeItem[], edges: PlanEdgeItem[]): string {
	const lang = detectUiLang(currentPlan?.title ?? nodes[0]?.title);
	const t = stringsFor(lang);
	if (nodes.length === 0) return `<div style="padding:16px" class="lh-muted">${escapeHtml(t.emptyPlan)}</div>`;

	const depth = new Map<string, number>();
	for (const n of nodes) depth.set(n.id, 0);
	for (let iter = 0; iter < nodes.length; iter++) {
		let changed = false;
		for (const e of edges) {
			const next = (depth.get(e.from) ?? 0) + 1;
			if (next > (depth.get(e.to) ?? 0)) {
				depth.set(e.to, next);
				changed = true;
			}
		}
		if (!changed) break;
	}

	const parentsOf = new Map<string, string[]>();
	for (const e of edges) {
		const arr = parentsOf.get(e.to) ?? [];
		arr.push(e.from);
		parentsOf.set(e.to, arr);
	}

	const levels = new Map<number, PlanNodeItem[]>();
	for (const n of nodes) {
		const d = depth.get(n.id) ?? 0;
		const arr = levels.get(d) ?? [];
		arr.push(n);
		levels.set(d, arr);
	}

	const nodeW = 200;
	const gapX = 28;
	const gapY = 44;
	const wrappedLines = new Map<string, string[]>();
	const nodeHeight = new Map<string, number>();
	for (const n of nodes) {
		const lines = wrapTitle(n.title, 24, 3);
		wrappedLines.set(n.id, lines);
		nodeHeight.set(n.id, 28 + lines.length * 15);
	}

	const sortedLevels = [...levels.keys()].sort((a, b) => a - b);
	const maxCols = Math.max(...sortedLevels.map((l) => levels.get(l)!.length), 1);
	const totalW = Math.max(360, maxCols * (nodeW + gapX) + 32);

	// Order each level by barycenter of parents to minimize edge crossings
	const pos = new Map<string, { x: number; y: number; h: number }>();
	let curY = 20;
	for (const lvl of sortedLevels) {
		const row = levels.get(lvl)!;
		if (lvl > 0 && row.length > 1) {
			row.sort((a, b) => {
				const pa = parentsOf.get(a.id) ?? [];
				const pb = parentsOf.get(b.id) ?? [];
				const avgA =
					pa.length > 0
						? pa.reduce((s, pid) => s + (pos.get(pid)?.x ?? 0), 0) / pa.length
						: 0;
				const avgB =
					pb.length > 0
						? pb.reduce((s, pid) => s + (pos.get(pid)?.x ?? 0), 0) / pb.length
						: 0;
				return avgA - avgB;
			});
		}
		const rowW = row.length * nodeW + (row.length - 1) * gapX;
		const startX = (totalW - rowW) / 2;
		let rowMaxH = 44;
		row.forEach((n, ci) => {
			const h = nodeHeight.get(n.id) ?? 44;
			if (h > rowMaxH) rowMaxH = h;
			pos.set(n.id, { x: startX + ci * (nodeW + gapX), y: curY, h });
		});
		curY += rowMaxH + gapY;
	}

	const totalH = Math.max(180, curY - gapY + 24);
	baseW = totalW;
	baseH = totalH;
	if (!hasInitializedView) {
		vbX = 0;
		vbY = 0;
		vbW = totalW;
		vbH = totalH;
		hasInitializedView = true;
	}

	const edgesSvg = edges
		.map((e) => {
			const a = pos.get(e.from);
			const b = pos.get(e.to);
			if (!a || !b) return "";
			const x1 = a.x + nodeW / 2;
			const y1 = a.y + a.h;
			const x2 = b.x + nodeW / 2;
			const y2 = b.y;
			const cy = (y1 + y2) / 2;
			return `<path d="M ${x1} ${y1} C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${y2}" fill="none" stroke="var(--lh-border)" stroke-width="2" marker-end="url(#lh-arrow)" />`;
		})
		.join("");

	const nodesSvg = nodes
		.map((n) => {
			const p = pos.get(n.id)!;
			const status = n.status ?? "upcoming";
			const isSelected = selectedNodeId === n.id;
			const stroke = isSelected
				? "#f59e0b"
				: status === "current"
					? "#2563eb"
					: status === "visited"
						? "#16a34a"
						: "var(--lh-border)";
			const fill =
				status === "current"
					? "rgba(37,99,235,0.14)"
					: status === "visited"
						? "rgba(22,163,74,0.10)"
						: "var(--lh-bg)";
			const lines = wrappedLines.get(n.id) ?? [n.title];
			const tspans = lines
				.map(
					(line, idx) =>
						`<tspan x="${nodeW / 2}" dy="${idx === 0 ? 0 : 15}">${escapeHtml(line)}</tspan>`,
				)
				.join("");
			return `<g class="lh-plan-node" data-id="${escapeHtml(n.id)}" style="cursor:pointer" transform="translate(${p.x},${p.y})">
        <title>${escapeHtml(n.title)} (${escapeHtml(n.id)})</title>
        <rect width="${nodeW}" height="${p.h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${status === "current" || isSelected ? 2.5 : 1.5}" />
        <text x="${nodeW / 2}" y="18" text-anchor="middle" fill="var(--lh-fg)" font-size="12" font-weight="600">${tspans}</text>
        <text x="${nodeW / 2}" y="${p.h - 7}" text-anchor="middle" fill="var(--lh-fg-muted)" font-size="10">${escapeHtml(n.id)}</text>
      </g>`;
		})
		.join("");

	return `<svg id="lh-plan-svg" width="100%" height="100%" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <marker id="lh-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
        <polygon points="0 0, 8 3, 0 6" fill="var(--lh-fg-muted)" />
      </marker>
    </defs>
    ${edgesSvg}
    ${nodesSvg}
  </svg>`;
}

function attachPanZoom(): void {
	const wrap = document.getElementById("lh-dag-wrap");
	const svg = document.getElementById("lh-plan-svg") as SVGSVGElement | null;
	if (!wrap || !svg) return;

	const updateViewBox = () => {
		svg.setAttribute("viewBox", `${vbX} ${vbY} ${vbW} ${vbH}`);
	};

	wrap.onwheel = (ev) => {
		ev.preventDefault();
		const rect = wrap.getBoundingClientRect();
		const mx = (ev.clientX - rect.left) / Math.max(rect.width, 1);
		const my = (ev.clientY - rect.top) / Math.max(rect.height, 1);
		const factor = ev.deltaY > 0 ? 1.12 : 0.89;
		const newW = Math.max(160, Math.min(baseW * 3, vbW * factor));
		const newH = Math.max(120, Math.min(baseH * 3, vbH * factor));
		vbX += (vbW - newW) * mx;
		vbY += (vbH - newH) * my;
		vbW = newW;
		vbH = newH;
		updateViewBox();
	};

	let dragging = false;
	let startX = 0;
	let startY = 0;
	let startVbX = 0;
	let startVbY = 0;

	wrap.onpointerdown = (ev) => {
		if ((ev.target as HTMLElement).closest(".lh-plan-node, .lh-dag-controls")) return;
		dragging = true;
		startX = ev.clientX;
		startY = ev.clientY;
		startVbX = vbX;
		startVbY = vbY;
		wrap.classList.add("panning");
		wrap.setPointerCapture(ev.pointerId);
	};
	wrap.onpointermove = (ev) => {
		if (!dragging) return;
		const rect = wrap.getBoundingClientRect();
		const dx = ((ev.clientX - startX) / Math.max(rect.width, 1)) * vbW;
		const dy = ((ev.clientY - startY) / Math.max(rect.height, 1)) * vbH;
		vbX = startVbX - dx;
		vbY = startVbY - dy;
		updateViewBox();
	};
	wrap.onpointerup = (ev) => {
		if (!dragging) return;
		dragging = false;
		wrap.classList.remove("panning");
		try {
			wrap.releasePointerCapture(ev.pointerId);
		} catch {
			// ignore
		}
	};

	const fitBtn = document.getElementById("lh-plan-fit");
	if (fitBtn) {
		fitBtn.onclick = () => {
			vbX = 0;
			vbY = 0;
			vbW = baseW;
			vbH = baseH;
			updateViewBox();
		};
	}
}

function render(): void {
	const rawNodes = currentPlan?.nodes ?? currentPlan?.tree?.nodes ?? [];
	const visitedSet = new Set(currentPlan?.visited ?? []);
	const nodes: PlanNodeItem[] = rawNodes.map((n) => ({
		...n,
		status: n.status ?? (currentPlan?.current === n.id ? "current" : visitedSet.has(n.id) ? "visited" : "upcoming"),
	}));
	const edges = currentPlan?.tree?.edges ?? [];
	const lang = detectUiLang(currentPlan?.title ?? nodes[0]?.title);
	const t = stringsFor(lang);

	const cov = currentPlan?.coverage;
	const covBadgeHtml =
		cov !== undefined
			? cov.uncoveredSteps > 0
				? `<span class="lh-badge ${cov.shouldExtractMilestone ? "warn" : "accent"}">${escapeHtml(t.uncoveredBadge(cov.uncoveredSteps))}</span>`
				: `<span class="lh-badge ok">${escapeHtml(t.allCoveredBadge)}</span>`
			: "";

	const selectedNode = selectedNodeId ? nodes.find((n) => n.id === selectedNodeId) : undefined;
	const statusLabel = (st?: string) =>
		st === "visited" ? t.visited : st === "current" ? t.current : t.upcoming;
	const qCount = selectedNode ? (currentPlan?.nodeQuestionCounts?.[selectedNode.id] ?? 0) : 0;

	const inspectorHtml = selectedNode
		? `<div class="lh-node-inspector">
        <div class="lh-between">
          <strong>${escapeHtml(selectedNode.title)}</strong>
          <button id="lh-close-insp" class="lh-btn sm">×</button>
        </div>
        <div class="lh-row">
          <span class="lh-badge">${escapeHtml(selectedNode.id)}</span>
          <span class="lh-badge ${selectedNode.status === "visited" ? "ok" : selectedNode.status === "current" ? "accent" : ""}">${escapeHtml(t.nodeInspectorStatus)}: ${escapeHtml(statusLabel(selectedNode.status))}</span>
          <span class="lh-muted">${escapeHtml(t.nodeInspectorQuestions(qCount))}</span>
        </div>
      </div>`
		: "";

	root.innerHTML = `
    <div class="lh-card">
      <div class="lh-between">
        <div>
          <h3 class="lh-title">${escapeHtml(currentPlan?.title || t.lessonPlanTitle)}</h3>
          <div class="lh-legend">
            <span><span class="lh-dot" style="background:#16a34a"></span>${escapeHtml(t.visited)}</span>
            <span><span class="lh-dot" style="background:#2563eb"></span>${escapeHtml(t.current)}</span>
            <span><span class="lh-dot" style="background:#94a3b8"></span>${escapeHtml(t.upcoming)}</span>
          </div>
        </div>
        <div class="lh-row">
          ${covBadgeHtml}
          ${
						currentPlan?.sessionId
							? `<button id="lh-plan-extract" class="lh-btn sm primary" ${(cov?.uncoveredSteps ?? 0) === 0 ? "disabled" : ""}>${escapeHtml(t.extractToGraph)}</button>`
							: ""
					}
          <button id="lh-plan-refresh" class="lh-btn sm">${escapeHtml(t.refresh)}</button>
        </div>
      </div>
      ${statusMessage ? `<div class="lh-muted">${escapeHtml(statusMessage)}</div>` : ""}
      <div id="lh-dag-wrap" class="lh-dag-wrap">
        <div class="lh-dag-controls">
          <button id="lh-plan-fit" class="lh-btn sm">${escapeHtml(t.fit)}</button>
        </div>
        ${renderDagSvg(nodes, edges)}
      </div>
      ${inspectorHtml}
    </div>`;

	document.getElementById("lh-plan-refresh")!.onclick = () => void pollSession(true);
	const extractBtn = document.getElementById("lh-plan-extract");
	if (extractBtn && currentPlan?.sessionId) {
		const sid = currentPlan.sessionId;
		extractBtn.onclick = async () => {
			await app.sendMessage({
				role: "user",
				content: [{ type: "text", text: t.extractChatMessage(sid) }],
			});
		};
	}
	root.querySelectorAll<SVGGElement>(".lh-plan-node").forEach((el) => {
		el.onclick = () => {
			selectedNodeId = selectedNodeId === el.dataset.id ? null : (el.dataset.id ?? null);
			render();
		};
	});
	const closeInsp = document.getElementById("lh-close-insp");
	if (closeInsp) {
		closeInsp.onclick = () => {
			selectedNodeId = null;
			render();
		};
	}

	attachPanZoom();
	notifySizeChanged(app);
}

render();
