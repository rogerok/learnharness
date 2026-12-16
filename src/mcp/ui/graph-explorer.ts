import { fuzzyScore } from "../../core/fuzzy.ts";
import { detectUiLang, stringsFor } from "./i18n.ts";
import { renderMarkdownAndMath } from "./markdown.ts";
import { BASE_CSS, createConnectedApp, escapeHtml, notifySizeChanged } from "./shared.ts";

interface GraphNodeItem {
	id: string;
	name: string;
	statement: string;
	aliases: string[];
}

interface GraphChainItem {
	id: string;
	premises: string[];
	conclusion: string;
}

interface ClusterItem {
	id: string;
	label: string | null;
	members: string[];
}

interface SourceFolder {
	id: string;
	name: string;
	parentId: string | null;
	createdAt: string;
}

interface SourceEntry {
	id: string;
	kind: "chat" | "notes" | "missing";
	label: string | null;
	createdAt: string | null;
	filePath?: string;
}

interface SourceDirectory {
	organization: {
		version: 1;
		folders: SourceFolder[];
		placements: Record<string, { folderId: string | null; name?: string }>;
	};
	sources: SourceEntry[];
}

interface NodeCognitiveOverlay {
	status: "unassessed" | "misconception" | "fragile" | "due" | "mastered";
	mastery: number;
	retrievability: number | null;
	effectiveMastery: number;
	isDue: boolean;
	overdueDays: number;
	dueAt: string | null;
	stabilityDays: number;
	reps: number;
	lapses: number;
	implicitReviews: number;
	lastImplicitCreditFrom: string | null;
	prerequisiteReady: boolean;
	weakPrerequisites: string[];
	activeMisconceptions: Array<{
		id: string;
		wrongBelief: string;
		correction: string;
		severity: string;
		status: string;
	}>;
}

interface CognitiveSummaryOverlay {
	totalNodes: number;
	masteredCount: number;
	dueCount: number;
	fragileCount: number;
	unassessedCount: number;
	activeMisconceptionsCount: number;
	dueNodeIds: string[];
}

interface SnapshotPayload {
	snapshot?: {
		nodes: GraphNodeItem[];
		propositions: GraphNodeItem[];
		edges: Array<{ from: string; to: string }>;
		chains: GraphChainItem[];
		clusters?: ClusterItem[];
		sessions: Record<string, string>;
		fileSources: Record<string, string>;
		nodeSessions: Record<string, string[]>;
		positions?: Record<string, { x: number; y: number }>;
	};
	sourceDirectory?: SourceDirectory;
	cognitive?: Record<string, NodeCognitiveOverlay>;
	cognitiveSummary?: CognitiveSummaryOverlay;
	query?: string;
	sourceId?: string;
}

type InspectorTab = "propositions" | "chains" | "sources";

const EXTRA_CSS = `
.lh-layout {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}
@media (min-width: 760px) {
  .lh-layout { grid-template-columns: 1.55fr 1fr; }
}
.lh-canvas {
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
  height: 440px;
  overflow: hidden;
  position: relative;
  user-select: none;
  cursor: grab;
}
.lh-canvas.panning { cursor: grabbing; }
.lh-canvas-controls {
  position: absolute;
  top: 8px;
  right: 8px;
  display: flex;
  gap: 4px;
  z-index: 2;
}
.lh-inspector {
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
  padding: 12px;
  height: 440px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.lh-tabs {
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--lh-border);
  padding-bottom: 6px;
}
.lh-tab {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--lh-fg-muted);
  border-radius: 6px;
  padding: 4px 9px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.lh-tab.active {
  background: var(--lh-bg);
  border-color: var(--lh-border);
  color: var(--lh-fg);
}
.lh-list-item {
  padding: 7px 9px;
  border: 1px solid var(--lh-border);
  border-radius: 6px;
  background: var(--lh-bg);
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.lh-list-item.active { border-color: var(--lh-accent); }
.lh-item-main { flex: 1; min-width: 0; cursor: pointer; }
.lh-confirm-box {
  padding: 10px;
  border: 1px solid rgba(220, 38, 38, 0.45);
  background: var(--lh-err-bg);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.lh-chain-row {
  padding: 7px 9px;
  border: 1px solid var(--lh-border);
  border-radius: 6px;
  background: var(--lh-bg);
  font-size: 12.5px;
  line-height: 1.45;
}
.lh-chain-link {
  color: var(--lh-accent);
  cursor: pointer;
  font-weight: 500;
}
.lh-chain-link:hover { text-decoration: underline; }
.lh-folder-box {
  border: 1px solid var(--lh-border);
  border-radius: 6px;
  background: var(--lh-bg);
  padding: 7px 9px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.lh-toast {
  padding: 7px 10px;
  border-radius: 6px;
  background: var(--lh-ok-bg);
  color: var(--lh-ok);
  font-size: 12.5px;
  font-weight: 500;
}
.lh-cog-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}
.lh-cog-stat {
  border: 1px solid var(--lh-border);
  border-radius: 6px;
  background: var(--lh-bg);
  padding: 6px 8px;
}
.lh-cog-stat .k {
  font-size: 10.5px;
  color: var(--lh-fg-muted);
}
.lh-cog-stat .v {
  font-size: 13px;
  font-weight: 700;
  margin-top: 2px;
}
.lh-mc-card {
  border: 1px solid rgba(220, 38, 38, 0.35);
  background: var(--lh-err-bg);
  border-radius: 6px;
  padding: 7px 9px;
  font-size: 12px;
  line-height: 1.45;
  margin-top: 4px;
}
`;

const style = document.createElement("style");
style.textContent = BASE_CSS + EXTRA_CSS;
document.head.appendChild(style);

const root = document.getElementById("root")!;
let payload: SnapshotPayload | null = null;
let searchQuery = "";
let selectedSource = "";
let selectedFolderId = "";
let selectedNodeId: string | null = null;
let hoveredNodeId: string | null = null;
let activeTab: InspectorTab = "propositions";
let checkedNodeIds = new Set<string>();
let visibleLimit = 50;
let confirmDeleteNodeId: string | null = null;
let newFolderName = "";
let loading = false;
let errorMsg = "";
let toastMsg = "";

// Local mutable coordinates (for smooth node drag + debounced server save)
let coords = new Map<string, { x: number; y: number }>();
let dirtyPositions: Record<string, { x: number; y: number }> = {};
let saveTimer: number | null = null;

// Viewport state
let vbX = -240;
let vbY = -180;
let vbW = 480;
let vbH = 360;
let defaultVb = { x: -240, y: -180, w: 480, h: 360 };
let hasInitializedView = false;

function clusterHue(id: string): number {
	let hash = 2166136261;
	for (let i = 0; i < id.length; i++) {
		hash ^= id.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return Math.abs(hash) % 360;
}

function syncCoordsFromSnapshot(): void {
	const snap = payload?.snapshot;
	if (!snap) return;
	const positions = snap.positions ?? {};
	const next = new Map<string, { x: number; y: number }>();
	snap.nodes.forEach((n, idx) => {
		const existing = dirtyPositions[n.id] ?? positions[n.id] ?? coords.get(n.id);
		if (existing) {
			next.set(n.id, { x: existing.x, y: existing.y });
		} else {
			const angle = (2 * Math.PI * idx) / Math.max(snap.nodes.length, 1);
			const r = 160 + (idx % 3) * 35;
			next.set(n.id, { x: Math.cos(angle) * r, y: Math.sin(angle) * r });
		}
	});
	coords = next;
	computeDefaultViewBox(snap.nodes.map((n) => n.id));
	if (!hasInitializedView) {
		vbX = defaultVb.x;
		vbY = defaultVb.y;
		vbW = defaultVb.w;
		vbH = defaultVb.h;
		hasInitializedView = true;
	}
}

function computeDefaultViewBox(nodeIds: string[]): void {
	const pts = nodeIds.map((id) => coords.get(id)).filter((p): p is { x: number; y: number } => Boolean(p));
	if (pts.length === 0) {
		defaultVb = { x: -240, y: -180, w: 480, h: 360 };
		return;
	}
	const xs = pts.map((p) => p.x);
	const ys = pts.map((p) => p.y);
	const minX = Math.min(...xs) - 100;
	const maxX = Math.max(...xs) + 100;
	const minY = Math.min(...ys) - 70;
	const maxY = Math.max(...ys) + 70;
	defaultVb = {
		x: minX,
		y: minY,
		w: Math.max(320, maxX - minX),
		h: Math.max(240, maxY - minY),
	};
}

function handleToolResult(result: unknown): void {
	const sc = (result as { structuredContent?: unknown })?.structuredContent as SnapshotPayload | undefined;
	if (!sc?.snapshot) return;
	payload = sc;
	searchQuery = sc.query ?? searchQuery;
	selectedSource = sc.sourceId ?? selectedSource;
	syncCoordsFromSnapshot();
	render();
}

const app = createConnectedApp("LearnHarness Knowledge Graph", {
	onToolResult: handleToolResult,
	onReady: () => {
		if (!payload) void loadGraph();
	},
});

async function loadGraph(): Promise<void> {
	loading = true;
	errorMsg = "";
	render();
	try {
		const res = await app.callServerTool({
			name: "graph_view",
			arguments: {},
		});
		const sc = (res as { structuredContent?: unknown })?.structuredContent as SnapshotPayload | undefined;
		if (sc?.snapshot) {
			payload = sc;
			syncCoordsFromSnapshot();
		}
	} catch (err) {
		errorMsg = err instanceof Error ? err.message : String(err);
	} finally {
		loading = false;
		render();
	}
}

function scheduleSavePositions(): void {
	if (saveTimer !== null) window.clearTimeout(saveTimer);
	saveTimer = window.setTimeout(async () => {
		const toSave = { ...dirtyPositions };
		dirtyPositions = {};
		if (Object.keys(toSave).length === 0) return;
		try {
			await app.callServerTool({
				name: "graph_save_positions",
				arguments: { positions: toSave },
			});
		} catch {
			// Ignore transient position save failures
		}
	}, 300);
}

async function deleteSelectedNode(nodeId: string): Promise<void> {
	loading = true;
	confirmDeleteNodeId = null;
	render();
	try {
		await app.callServerTool({ name: "graph_delete_node", arguments: { nodeId } });
		selectedNodeId = null;
		checkedNodeIds.delete(nodeId);
		await loadGraph();
	} catch (err) {
		errorMsg = err instanceof Error ? err.message : String(err);
		loading = false;
		render();
	}
}

async function organizeSources(args: Record<string, unknown>): Promise<void> {
	loading = true;
	errorMsg = "";
	render();
	try {
		const res = await app.callServerTool({
			name: "graph_organize_sources",
			arguments: args,
		});
		if ((res as { isError?: boolean })?.isError) {
			const msg =
				(res as { content?: Array<{ text?: string }> })?.content?.[0]?.text ?? "Organization error";
			errorMsg = msg;
		} else {
			await loadGraph();
			return;
		}
	} catch (err) {
		errorMsg = err instanceof Error ? err.message : String(err);
	} finally {
		loading = false;
		render();
	}
}

async function deleteSource(sourceId: string, mode: "preserve-graph" | "delete-nodes"): Promise<void> {
	loading = true;
	errorMsg = "";
	render();
	try {
		await app.callServerTool({
			name: "graph_delete_source",
			arguments: { sourceId, mode },
		});
		if (selectedSource === sourceId) selectedSource = "";
		await loadGraph();
	} catch (err) {
		errorMsg = err instanceof Error ? err.message : String(err);
		loading = false;
		render();
	}
}

async function startPracticeForIds(ids: string[]): Promise<void> {
	if (ids.length === 0) return;
	const lang = detectUiLang(payload?.snapshot?.propositions[0]?.name);
	const t = stringsFor(lang);
	const prompt =
		lang === "ru"
			? `/practice Начни практическую сессию по выбранным утверждениям из графа знаний (selectedNodeIds: ${JSON.stringify(ids)}).`
			: `/practice Start a practice session targeting these knowledge graph propositions (selectedNodeIds: ${JSON.stringify(ids)}).`;
	try {
		await app.sendMessage({
			role: "user",
			content: [{ type: "text", text: prompt }],
		});
	} catch {
		try {
			await navigator.clipboard.writeText(prompt);
		} catch {
			// Clipboard may be unavailable in restricted iframe
		}
		toastMsg = t.practiceCopiedToast;
		render();
		window.setTimeout(() => {
			toastMsg = "";
			render();
		}, 4000);
	}
}

function sourceIdsInFolder(dir: SourceDirectory | undefined, folderId: string): Set<string> {
	const out = new Set<string>();
	if (!dir) return out;
	const childFolders = new Set<string>([folderId]);
	let added = true;
	while (added) {
		added = false;
		for (const f of dir.organization.folders) {
			if (f.parentId && childFolders.has(f.parentId) && !childFolders.has(f.id)) {
				childFolders.add(f.id);
				added = true;
			}
		}
	}
	for (const s of dir.sources) {
		const pl = dir.organization.placements[s.id];
		if (pl?.folderId && childFolders.has(pl.folderId)) {
			out.add(s.id);
		}
	}
	return out;
}

function renderGraphSvg(
	canvasNodes: GraphNodeItem[],
	edges: Array<{ from: string; to: string }>,
	clusters: ClusterItem[],
): string {
	const lang = detectUiLang(canvasNodes[0]?.name);
	const t = stringsFor(lang);
	if (canvasNodes.length === 0) {
		return `<div style="padding:16px" class="lh-muted">${escapeHtml(t.noMatchingProps)}</div>`;
	}

	const visibleIds = new Set(canvasNodes.map((n) => n.id));
	const focusId = hoveredNodeId ?? selectedNodeId;

	// Cluster hulls (rounded bounding boxes with deterministic hue)
	const clustersSvg = clusters
		.map((cl) => {
			const memberPts = cl.members
				.filter((id) => visibleIds.has(id))
				.map((id) => coords.get(id))
				.filter((p): p is { x: number; y: number } => Boolean(p));
			if (memberPts.length < 2) return "";
			const minX = Math.min(...memberPts.map((p) => p.x)) - 34;
			const maxX = Math.max(...memberPts.map((p) => p.x)) + 34;
			const minY = Math.min(...memberPts.map((p) => p.y)) - 26;
			const maxY = Math.max(...memberPts.map((p) => p.y)) + 34;
			const hue = clusterHue(cl.id);
			return `<g class="g-cluster">
        <rect x="${minX}" y="${minY}" width="${maxX - minX}" height="${maxY - minY}" rx="18"
          fill="hsla(${hue}, 65%, 55%, 0.08)" stroke="hsla(${hue}, 65%, 50%, 0.30)" stroke-width="1.5" stroke-dasharray="4 3" />
        ${
					cl.label
						? `<text x="${minX + 10}" y="${minY + 14}" fill="hsla(${hue}, 65%, 45%, 0.9)" font-size="10.5" font-weight="600">${escapeHtml(cl.label)}</text>`
						: ""
				}
      </g>`;
		})
		.join("");

	const edgesSvg = edges
		.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to))
		.map((e) => {
			const a = coords.get(e.from);
			const b = coords.get(e.to);
			if (!a || !b) return "";
			const isHighlighted = focusId !== null && (e.from === focusId || e.to === focusId);
			const stroke = isHighlighted ? "var(--lh-accent)" : "var(--lh-border)";
			const width = isHighlighted ? 2.6 : 1.7;
			const opacity = focusId && !isHighlighted ? 0.35 : 0.9;
			return `<line class="g-edge" data-from="${escapeHtml(e.from)}" data-to="${escapeHtml(e.to)}"
        x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"
        stroke="${stroke}" stroke-width="${width}" stroke-opacity="${opacity}" marker-end="url(#g-arrow)" />`;
		})
		.join("");

	const nodesSvg = canvasNodes
		.map((n) => {
			const p = coords.get(n.id);
			if (!p) return "";
			const isImp = n.id.startsWith("arg_");
			if (isImp) {
				return `<g class="g-imp" data-id="${escapeHtml(n.id)}" transform="translate(${p.x},${p.y})">
          <title>${escapeHtml(n.id)}</title>
          <circle r="5.5" fill="var(--lh-bg)" stroke="var(--lh-fg-muted)" stroke-width="1.6" />
          <text y="3" text-anchor="middle" fill="var(--lh-fg-muted)" font-size="8" font-weight="700">∧</text>
        </g>`;
			}
			const isSel = selectedNodeId === n.id;
			const isChecked = checkedNodeIds.has(n.id);
			const cog = payload?.cognitive?.[n.id];
			const label = n.name.length > 26 ? `${n.name.slice(0, 24)}…` : n.name;
			let stroke = "var(--lh-fg)";
			let fill = "var(--lh-bg)";
			if (cog) {
				if (cog.status === "mastered") {
					stroke = "#16a34a";
					fill = "rgba(22,163,74,0.18)";
				} else if (cog.status === "due") {
					stroke = "#d97706";
					fill = "rgba(217,119,6,0.20)";
				} else if (cog.status === "misconception") {
					stroke = "#dc2626";
					fill = "rgba(220,38,38,0.22)";
				} else if (cog.status === "fragile") {
					stroke = "#ea580c";
					fill = "rgba(234,88,12,0.14)";
				}
			}
			if (isChecked) {
				stroke = "#16a34a";
				fill = "rgba(22,163,74,0.28)";
			}
			if (isSel) {
				stroke = "#2563eb";
				fill = "#2563eb";
			}
			const cogTip = cog
				? ` · BKT ${Math.round(cog.mastery * 100)}%${cog.retrievability !== null ? ` · R ${Math.round(cog.retrievability * 100)}%` : ""} (${cog.status})`
				: "";
			return `<g class="g-node" data-id="${escapeHtml(n.id)}" style="cursor:grab" transform="translate(${p.x},${p.y})">
        <title>${escapeHtml(n.name + cogTip)}</title>
        <circle r="${isSel ? 11 : 8.5}" fill="${fill}" stroke="${stroke}" stroke-width="${isSel || isChecked || (cog && cog.status !== "unassessed") ? 2.4 : 1.8}" />
        <text y="22" text-anchor="middle" fill="var(--lh-fg)" font-size="11" font-weight="600">${escapeHtml(label)}</text>
      </g>`;
		})
		.join("");

	return `<svg id="g-svg" width="100%" height="100%" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <marker id="g-arrow" markerWidth="7" markerHeight="5" refX="14" refY="2.5" orient="auto">
        <polygon points="0 0, 7 2.5, 0 5" fill="var(--lh-fg-muted)" />
      </marker>
    </defs>
    ${clustersSvg}
    ${edgesSvg}
    ${nodesSvg}
  </svg>`;
}

function attachCanvasInteractions(): void {
	const canvas = document.getElementById("g-canvas");
	const svg = document.getElementById("g-svg") as SVGSVGElement | null;
	if (!canvas || !svg) return;

	const setVb = () => {
		svg.setAttribute("viewBox", `${vbX} ${vbY} ${vbW} ${vbH}`);
	};

	const zoomBy = (factor: number, mx = 0.5, my = 0.5) => {
		const newW = Math.max(120, Math.min(defaultVb.w * 4, vbW * factor));
		const newH = Math.max(90, Math.min(defaultVb.h * 4, vbH * factor));
		vbX += (vbW - newW) * mx;
		vbY += (vbH - newH) * my;
		vbW = newW;
		vbH = newH;
		setVb();
	};

	canvas.onwheel = (ev) => {
		ev.preventDefault();
		const rect = canvas.getBoundingClientRect();
		const mx = (ev.clientX - rect.left) / Math.max(rect.width, 1);
		const my = (ev.clientY - rect.top) / Math.max(rect.height, 1);
		zoomBy(ev.deltaY > 0 ? 1.12 : 0.89, mx, my);
	};

	const zin = document.getElementById("g-zoom-in");
	const zout = document.getElementById("g-zoom-out");
	const zfit = document.getElementById("g-zoom-fit");
	if (zin) zin.onclick = () => zoomBy(0.8);
	if (zout) zout.onclick = () => zoomBy(1.25);
	if (zfit) {
		zfit.onclick = () => {
			vbX = defaultVb.x;
			vbY = defaultVb.y;
			vbW = defaultVb.w;
			vbH = defaultVb.h;
			setVb();
		};
	}

	let mode: "none" | "pan" | "drag" = "none";
	let dragNodeId: string | null = null;
	let dragMoved = false;
	let startClientX = 0;
	let startClientY = 0;
	let startVbX = 0;
	let startVbY = 0;
	let startNodeX = 0;
	let startNodeY = 0;

	canvas.onpointerdown = (ev) => {
		if ((ev.target as HTMLElement).closest(".lh-canvas-controls")) return;
		const nodeEl = (ev.target as Element).closest(".g-node") as SVGGElement | null;
		startClientX = ev.clientX;
		startClientY = ev.clientY;
		dragMoved = false;

		if (nodeEl && nodeEl.dataset.id) {
			mode = "drag";
			dragNodeId = nodeEl.dataset.id;
			const p = coords.get(dragNodeId);
			startNodeX = p?.x ?? 0;
			startNodeY = p?.y ?? 0;
			canvas.setPointerCapture(ev.pointerId);
		} else {
			mode = "pan";
			startVbX = vbX;
			startVbY = vbY;
			canvas.classList.add("panning");
			canvas.setPointerCapture(ev.pointerId);
		}
	};

	canvas.onpointermove = (ev) => {
		if (mode === "none") return;
		const rect = canvas.getBoundingClientRect();
		const dxPx = ev.clientX - startClientX;
		const dyPx = ev.clientY - startClientY;
		if (Math.hypot(dxPx, dyPx) > 3) dragMoved = true;

		const dxWorld = (dxPx / Math.max(rect.width, 1)) * vbW;
		const dyWorld = (dyPx / Math.max(rect.height, 1)) * vbH;

		if (mode === "pan") {
			vbX = startVbX - dxWorld;
			vbY = startVbY - dyWorld;
			setVb();
		} else if (mode === "drag" && dragNodeId) {
			const nx = Math.round((startNodeX + dxWorld) * 10) / 10;
			const ny = Math.round((startNodeY + dyWorld) * 10) / 10;
			coords.set(dragNodeId, { x: nx, y: ny });
			dirtyPositions[dragNodeId] = { x: nx, y: ny };
			const nodeEl = svg.querySelector<SVGGElement>(`.g-node[data-id="${CSS.escape(dragNodeId)}"]`);
			if (nodeEl) nodeEl.setAttribute("transform", `translate(${nx},${ny})`);
			svg.querySelectorAll<SVGLineElement>(`.g-edge[data-from="${CSS.escape(dragNodeId)}"]`).forEach((l) => {
				l.setAttribute("x1", String(nx));
				l.setAttribute("y1", String(ny));
			});
			svg.querySelectorAll<SVGLineElement>(`.g-edge[data-to="${CSS.escape(dragNodeId)}"]`).forEach((l) => {
				l.setAttribute("x2", String(nx));
				l.setAttribute("y2", String(ny));
			});
		}
	};

	canvas.onpointerup = (ev) => {
		if (mode === "drag" && dragNodeId) {
			if (dragMoved) {
				scheduleSavePositions();
			} else {
				selectedNodeId = dragNodeId;
				activeTab = "propositions";
				confirmDeleteNodeId = null;
				render();
			}
		}
		mode = "none";
		dragNodeId = null;
		canvas.classList.remove("panning");
		try {
			canvas.releasePointerCapture(ev.pointerId);
		} catch {
			// ignore
		}
	};

	svg.querySelectorAll<SVGGElement>(".g-node").forEach((el) => {
		el.onmouseenter = () => {
			if (mode !== "none") return;
			hoveredNodeId = el.dataset.id ?? null;
			updateEdgeHighlights(svg);
		};
		el.onmouseleave = () => {
			if (mode !== "none") return;
			hoveredNodeId = null;
			updateEdgeHighlights(svg);
		};
	});
}

function updateEdgeHighlights(svg: SVGSVGElement): void {
	const focusId = hoveredNodeId ?? selectedNodeId;
	svg.querySelectorAll<SVGLineElement>(".g-edge").forEach((line) => {
		const isHi = focusId !== null && (line.dataset.from === focusId || line.dataset.to === focusId);
		line.setAttribute("stroke", isHi ? "var(--lh-accent)" : "var(--lh-border)");
		line.setAttribute("stroke-width", isHi ? "2.6" : "1.7");
		line.setAttribute("stroke-opacity", focusId && !isHi ? "0.35" : "0.9");
	});
}

function render(): void {
	const snap = payload?.snapshot;
	const dir = payload?.sourceDirectory;
	const allProps = snap?.propositions ?? [];
	const lang = detectUiLang(allProps[0]?.name ?? allProps[0]?.statement);
	const t = stringsFor(lang);

	const folderSources = selectedFolderId ? sourceIdsInFolder(dir, selectedFolderId) : null;
	const q = searchQuery.trim();

	const scoredProps = allProps
		.filter((n) => {
			if (selectedSource && !snap?.nodeSessions[n.id]?.includes(selectedSource)) return false;
			if (folderSources) {
				const nodeSrcs = snap?.nodeSessions[n.id] ?? [];
				if (!nodeSrcs.some((sid) => folderSources.has(sid))) return false;
			}
			return true;
		})
		.map((n) => ({
			node: n,
			score: q ? fuzzyScore(q, n.name, n.statement, ...n.aliases) : 0,
		}))
		.filter((x) => x.score !== null);

	if (q) {
		scoredProps.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
	}
	const filteredProps = scoredProps.map((x) => x.node);
	const propIds = new Set(filteredProps.map((n) => n.id));
	const visibleImps = (snap?.nodes ?? []).filter((n) => n.id.startsWith("arg_"));
	const canvasNodes = [
		...filteredProps,
		...visibleImps.filter((imp) => {
			const ch = snap?.chains.find((c) => c.id === imp.id);
			return ch && propIds.has(ch.conclusion) && ch.premises.every((p) => propIds.has(p));
		}),
	];

	const sourcesList: Array<{ id: string; label: string }> = [
		...Object.entries(snap?.sessions ?? {}).map(([id, label]) => ({ id, label })),
		...Object.entries(snap?.fileSources ?? {}).map(([id, label]) => ({ id, label })),
	];
	const sourceLabelOf = new Map(sourcesList.map((s) => [s.id, s.label]));
	const nameOf = new Map(allProps.map((n) => [n.id, n.name]));

	const selectedNode = selectedNodeId ? allProps.find((n) => n.id === selectedNodeId) : undefined;
	const relatedChains = selectedNode
		? (snap?.chains ?? []).filter((c) => c.conclusion === selectedNode.id || c.premises.includes(selectedNode.id))
		: [];

	const visibleChains = (snap?.chains ?? []).filter(
		(c) => propIds.has(c.conclusion) && c.premises.every((p) => propIds.has(p)),
	);

	const practiceTargetIds =
		checkedNodeIds.size > 0
			? [...checkedNodeIds]
			: selectedSource || selectedFolderId
				? filteredProps.map((n) => n.id)
				: [];

	let inspectorBody = "";
	if (activeTab === "propositions") {
		if (selectedNode) {
			const nodeSrcs = (snap?.nodeSessions[selectedNode.id] ?? []).map(
				(sid) => sourceLabelOf.get(sid) ?? sid,
			);
			const nodeCog = payload?.cognitive?.[selectedNode.id];
			const dueText = !nodeCog || !nodeCog.dueAt
				? t.unscheduled
				: nodeCog.isDue
					? t.dueNow
					: t.dueInDays(Math.max(0.1, (Date.parse(nodeCog.dueAt) - Date.now()) / 86_400_000));
			const cogBadgeCls =
				nodeCog?.status === "mastered"
					? "ok"
					: nodeCog?.status === "due" || nodeCog?.status === "fragile"
						? "warn"
						: nodeCog?.status === "misconception"
							? "err"
							: "";
			const cognitiveBlockHtml = nodeCog
				? `<div class="lh-cog-grid">
            <div class="lh-cog-stat"><div class="k">${escapeHtml(t.masteryLabel)}</div><div class="v">${Math.round(nodeCog.mastery * 100)}%</div></div>
            <div class="lh-cog-stat"><div class="k">${escapeHtml(t.retentionLabel)}</div><div class="v">${nodeCog.retrievability === null ? "—" : `${Math.round(nodeCog.retrievability * 100)}%`}</div></div>
            <div class="lh-cog-stat"><div class="k">${escapeHtml(t.dueLabel)}</div><div class="v">${escapeHtml(dueText)}</div></div>
          </div>
          ${
						nodeCog.implicitReviews > 0
							? `<div class="lh-muted" style="font-size:11.5px">${escapeHtml(t.fireCreditLabel(nodeCog.implicitReviews))}</div>`
							: ""
					}
          ${
						nodeCog.weakPrerequisites.length > 0
							? `<div><span class="lh-label">${escapeHtml(t.weakPrereqsLabel)}</span><div class="lh-muted">${nodeCog.weakPrerequisites.map((pid) => `<span class="lh-chain-link" data-jump="${escapeHtml(pid)}">${escapeHtml(nameOf.get(pid) ?? pid)}</span>`).join(" · ")}</div></div>`
							: ""
					}
          ${
						nodeCog.activeMisconceptions.length > 0
							? `<div><span class="lh-label">${escapeHtml(t.misconceptionsLabel)}</span>${nodeCog.activeMisconceptions
									.map(
										(m) =>
											`<div class="lh-mc-card"><div><strong>✗</strong> ${escapeHtml(m.wrongBelief)}</div><div><strong>✓</strong> ${escapeHtml(m.correction)}</div></div>`,
									)
									.join("")}</div>`
							: ""
					}`
				: "";
			const confirmHtml =
				confirmDeleteNodeId === selectedNode.id
					? `<div class="lh-confirm-box">
              <div style="font-size:12.5px;font-weight:600">${escapeHtml(t.confirmDeletePrompt(relatedChains.length))}</div>
              <div class="lh-row">
                <button id="g-del-confirm" class="lh-btn sm danger">${escapeHtml(t.confirmDeleteYes)}</button>
                <button id="g-del-cancel" class="lh-btn sm">${escapeHtml(t.cancel)}</button>
              </div>
            </div>`
					: "";

			inspectorBody = `
        <div class="lh-between">
          <div class="lh-row">
            <span class="lh-badge accent">${escapeHtml(selectedNode.id)}</span>
            ${nodeCog ? `<span class="lh-badge ${cogBadgeCls}">${escapeHtml(t.cogStatusLabel(nodeCog.status))}</span>` : ""}
          </div>
          <div class="lh-row">
            <button id="g-del-node" class="lh-btn sm danger">${escapeHtml(t.deleteBtn)}</button>
            <button id="g-back" class="lh-btn sm">${escapeHtml(t.backToList)}</button>
          </div>
        </div>
        ${confirmHtml}
        <h4 class="lh-title">${escapeHtml(selectedNode.name)}</h4>
        ${cognitiveBlockHtml}
        ${renderMarkdownAndMath(selectedNode.statement)}
        ${
					selectedNode.aliases.length > 0
						? `<div><span class="lh-label">${escapeHtml(t.aliasesLabel)}</span><div class="lh-muted">${selectedNode.aliases.map((a) => escapeHtml(a)).join(" · ")}</div></div>`
						: ""
				}
        ${
					nodeSrcs.length > 0
						? `<div><span class="lh-label">${escapeHtml(t.sourcesLabel)}</span><div class="lh-muted">${nodeSrcs.map((s) => escapeHtml(s)).join(" · ")}</div></div>`
						: ""
				}
        ${
					relatedChains.length > 0
						? `<div><span class="lh-label">${escapeHtml(t.chainsLabel)}</span>
                ${relatedChains
									.map(
										(c) =>
											`<div class="lh-chain-row" style="margin-top:4px">${c.premises
												.map(
													(p) =>
														`<span class="lh-chain-link" data-jump="${escapeHtml(p)}">${escapeHtml(nameOf.get(p) ?? p)}</span>`,
												)
												.join(" ∧ ")} ⇒ <span class="lh-chain-link" data-jump="${escapeHtml(c.conclusion)}">${escapeHtml(nameOf.get(c.conclusion) ?? c.conclusion)}</span></div>`,
									)
									.join("")}
              </div>`
						: ""
				}`;
		} else {
			const shown = filteredProps.slice(0, visibleLimit);
			const remaining = Math.max(0, filteredProps.length - shown.length);
			inspectorBody = `
        <div class="lh-between">
          <span class="lh-label" style="margin-bottom:0">${escapeHtml(t.propositionsCount(filteredProps.length))}</span>
          ${
						checkedNodeIds.size > 0
							? `<button id="g-clear-sel" class="lh-btn sm">${escapeHtml(t.clearSelection)} (${checkedNodeIds.size})</button>`
							: ""
					}
        </div>
        ${shown
					.map((n) => {
						const checked = checkedNodeIds.has(n.id);
						const cog = payload?.cognitive?.[n.id];
						const cogPillCls =
							cog?.status === "mastered"
								? "ok"
								: cog?.status === "due" || cog?.status === "fragile"
									? "warn"
									: cog?.status === "misconception"
										? "err"
										: "";
						const cogPill =
							cog && cog.status !== "unassessed"
								? `<span class="lh-badge ${cogPillCls}" style="margin-left:6px;font-size:10.5px">${Math.round(cog.mastery * 100)}%${cog.retrievability !== null ? ` · R ${Math.round(cog.retrievability * 100)}%` : ""}</span>`
								: "";
						return `<div class="lh-list-item ${checked ? "active" : ""}">
              <input type="checkbox" class="g-check" data-id="${escapeHtml(n.id)}" ${checked ? "checked" : ""} style="margin-top:3px">
              <div class="lh-item-main g-item" data-id="${escapeHtml(n.id)}">
                <div><strong>${escapeHtml(n.name)}</strong>${cogPill}</div>
                <div class="lh-muted">${escapeHtml(n.statement.slice(0, 120))}${n.statement.length > 120 ? "…" : ""}</div>
              </div>
            </div>`;
					})
					.join("")}
        ${
					remaining > 0
						? `<button id="g-load-more" class="lh-btn sm">${escapeHtml(t.loadMore(remaining))}</button>`
						: ""
				}`;
		}
	} else if (activeTab === "chains") {
		inspectorBody =
			visibleChains.length === 0
				? `<div class="lh-muted">${escapeHtml(t.emptyChains)}</div>`
				: visibleChains
						.map(
							(c) => `<div class="lh-chain-row">
                ${c.premises
									.map(
										(p) =>
											`<span class="lh-chain-link" data-jump="${escapeHtml(p)}">${escapeHtml(nameOf.get(p) ?? p)}</span>`,
									)
									.join(" ∧ ")} ⇒ <span class="lh-chain-link" data-jump="${escapeHtml(c.conclusion)}">${escapeHtml(nameOf.get(c.conclusion) ?? c.conclusion)}</span>
              </div>`,
						)
						.join("");
	} else {
		// Sources & folders tab
		const folders = dir?.organization.folders ?? [];
		const placements = dir?.organization.placements ?? {};
		const allSources = dir?.sources ?? [];
		const folderOptions = folders
			.map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)}</option>`)
			.join("");

		const foldersHtml = folders
			.map(
				(f) => `<div class="lh-folder-box">
          <div class="lh-between">
            <strong style="cursor:pointer" class="g-filter-folder" data-fid="${escapeHtml(f.id)}">📁 ${escapeHtml(f.name)}${selectedFolderId === f.id ? " ✓" : ""}</strong>
            <button class="lh-btn sm danger g-del-folder" data-fid="${escapeHtml(f.id)}">×</button>
          </div>
        </div>`,
			)
			.join("");

		const sourcesHtml =
			allSources.length === 0
				? `<div class="lh-muted">${escapeHtml(t.emptySources)}</div>`
				: allSources
						.map((s) => {
							const curFolder = placements[s.id]?.folderId ?? "";
							return `<div class="lh-folder-box">
                <div class="lh-between">
                  <strong style="cursor:pointer" class="g-filter-source" data-sid="${escapeHtml(s.id)}">${escapeHtml(s.label ?? s.id)}${selectedSource === s.id ? " ✓" : ""}</strong>
                  <span class="lh-badge">${escapeHtml(s.kind)}</span>
                </div>
                <div class="lh-row">
                  <select class="lh-select g-move-source" data-sid="${escapeHtml(s.id)}" style="flex:1;padding:4px 6px;font-size:12px">
                    <option value="">${escapeHtml(t.moveToRoot)}</option>
                    ${folders
											.map(
												(f) =>
													`<option value="${escapeHtml(f.id)}" ${curFolder === f.id ? "selected" : ""}>${escapeHtml(f.name)}</option>`,
											)
											.join("")}
                  </select>
                  <button class="lh-btn sm g-del-src-preserve" data-sid="${escapeHtml(s.id)}" title="${escapeHtml(t.deleteSourcePreserve)}">−src</button>
                  <button class="lh-btn sm danger g-del-src-all" data-sid="${escapeHtml(s.id)}" title="${escapeHtml(t.deleteSourceAll)}">×all</button>
                </div>
              </div>`;
						})
						.join("");

		inspectorBody = `
      <div class="lh-row">
        <input id="g-new-folder" class="lh-input" style="flex:1;padding:5px 8px" value="${escapeHtml(newFolderName)}" placeholder="${escapeHtml(t.folderNamePlaceholder)}">
        <button id="g-create-folder" class="lh-btn sm primary">${escapeHtml(t.createBtn)}</button>
      </div>
      ${folderOptions ? foldersHtml : ""}
      ${sourcesHtml}`;
	}

	const cogSum = payload?.cognitiveSummary;
	const dueNodeIds = cogSum?.dueNodeIds ?? [];

	root.innerHTML = `
    <div class="lh-card">
      <div class="lh-between">
        <div>
          <h3 class="lh-title">${escapeHtml(t.graphTitle)}</h3>
          <div class="lh-muted">${escapeHtml(t.graphStats(allProps.length, (snap?.chains ?? []).length, sourcesList.length))}</div>
          ${
						cogSum && cogSum.totalNodes > 0
							? `<div class="lh-muted" style="font-size:11.5px;margin-top:2px">${escapeHtml(t.cognitiveStatsLine(cogSum.masteredCount, cogSum.dueCount, cogSum.fragileCount, cogSum.activeMisconceptionsCount))}</div>`
							: ""
					}
        </div>
        <div class="lh-row">
          ${
						dueNodeIds.length > 0 && practiceTargetIds.length === 0
							? `<button id="g-practice-due" class="lh-btn sm primary">${escapeHtml(t.practiceDue(dueNodeIds.length))}</button>`
							: ""
					}
          ${
						practiceTargetIds.length > 0
							? `<button id="g-practice" class="lh-btn sm primary">${escapeHtml(t.practiceSelected(practiceTargetIds.length))}</button>`
							: ""
					}
          <button id="g-refresh" class="lh-btn sm" ${loading ? "disabled" : ""}>${escapeHtml(loading ? t.loading : t.refresh)}</button>
        </div>
      </div>
      <div class="lh-row">
        <input id="g-search" class="lh-input" style="flex:1;min-width:160px" value="${escapeHtml(searchQuery)}" placeholder="${escapeHtml(t.searchPlaceholder)}">
        <select id="g-source" class="lh-select" style="max-width:230px">
          <option value="">${escapeHtml(t.allSources)}</option>
          ${sourcesList
						.map(
							(s) =>
								`<option value="${escapeHtml(s.id)}" ${selectedSource === s.id ? "selected" : ""}>${escapeHtml(s.label)}</option>`,
						)
						.join("")}
        </select>
      </div>
      ${errorMsg ? `<div class="lh-badge err">${escapeHtml(errorMsg)}</div>` : ""}
      ${toastMsg ? `<div class="lh-toast">${escapeHtml(toastMsg)}</div>` : ""}
      <div class="lh-layout">
        <div id="g-canvas" class="lh-canvas">
          <div class="lh-canvas-controls">
            <button id="g-zoom-in" class="lh-btn sm">+</button>
            <button id="g-zoom-out" class="lh-btn sm">−</button>
            <button id="g-zoom-fit" class="lh-btn sm">${escapeHtml(t.fit)}</button>
          </div>
          ${renderGraphSvg(canvasNodes, snap?.edges ?? [], snap?.clusters ?? [])}
        </div>
        <div class="lh-inspector">
          <div class="lh-tabs">
            <button class="lh-tab ${activeTab === "propositions" ? "active" : ""}" data-tab="propositions">${escapeHtml(t.tabPropositions)}</button>
            <button class="lh-tab ${activeTab === "chains" ? "active" : ""}" data-tab="chains">${escapeHtml(t.tabChains)} (${visibleChains.length})</button>
            <button class="lh-tab ${activeTab === "sources" ? "active" : ""}" data-tab="sources">${escapeHtml(t.tabSources)}</button>
          </div>
          ${inspectorBody}
        </div>
      </div>
    </div>`;

	document.getElementById("g-refresh")!.onclick = () => void loadGraph();
	const pracBtn = document.getElementById("g-practice");
	if (pracBtn) {
		pracBtn.onclick = () => void startPracticeForIds(practiceTargetIds);
	}
	const pracDueBtn = document.getElementById("g-practice-due");
	if (pracDueBtn) {
		pracDueBtn.onclick = () => void startPracticeForIds(dueNodeIds.slice(0, 12));
	}

	const sInput = document.getElementById("g-search") as HTMLInputElement;
	sInput.oninput = () => {
		searchQuery = sInput.value;
		visibleLimit = 50;
		render();
	};
	const srcSelect = document.getElementById("g-source") as HTMLSelectElement;
	srcSelect.onchange = () => {
		selectedSource = srcSelect.value;
		selectedFolderId = "";
		visibleLimit = 50;
		render();
	};

	root.querySelectorAll<HTMLButtonElement>(".lh-tab").forEach((btn) => {
		btn.onclick = () => {
			activeTab = btn.dataset.tab as InspectorTab;
			render();
		};
	});

	root.querySelectorAll<HTMLElement>(".g-item").forEach((el) => {
		el.onclick = () => {
			selectedNodeId = el.dataset.id ?? null;
			confirmDeleteNodeId = null;
			render();
		};
	});
	root.querySelectorAll<HTMLInputElement>(".g-check").forEach((chk) => {
		chk.onchange = () => {
			const id = chk.dataset.id!;
			if (chk.checked) checkedNodeIds.add(id);
			else checkedNodeIds.delete(id);
			render();
		};
	});
	root.querySelectorAll<HTMLElement>(".lh-chain-link").forEach((el) => {
		el.onclick = () => {
			selectedNodeId = el.dataset.jump ?? null;
			activeTab = "propositions";
			confirmDeleteNodeId = null;
			render();
		};
	});

	const clearSel = document.getElementById("g-clear-sel");
	if (clearSel) {
		clearSel.onclick = () => {
			checkedNodeIds.clear();
			render();
		};
	}
	const loadMore = document.getElementById("g-load-more");
	if (loadMore) {
		loadMore.onclick = () => {
			visibleLimit += 50;
			render();
		};
	}
	const back = document.getElementById("g-back");
	if (back) {
		back.onclick = () => {
			selectedNodeId = null;
			confirmDeleteNodeId = null;
			render();
		};
	}
	const del = document.getElementById("g-del-node");
	if (del && selectedNode) {
		del.onclick = () => {
			confirmDeleteNodeId = selectedNode.id;
			render();
		};
	}
	const delConfirm = document.getElementById("g-del-confirm");
	if (delConfirm && selectedNode) {
		delConfirm.onclick = () => void deleteSelectedNode(selectedNode.id);
	}
	const delCancel = document.getElementById("g-del-cancel");
	if (delCancel) {
		delCancel.onclick = () => {
			confirmDeleteNodeId = null;
			render();
		};
	}

	const newFolderInp = document.getElementById("g-new-folder") as HTMLInputElement | null;
	if (newFolderInp) {
		newFolderInp.oninput = () => {
			newFolderName = newFolderInp.value;
		};
	}
	const createFolderBtn = document.getElementById("g-create-folder");
	if (createFolderBtn) {
		createFolderBtn.onclick = () => {
			if (!newFolderName.trim()) return;
			const name = newFolderName.trim();
			newFolderName = "";
			void organizeSources({ action: "create-folder", name, parentId: null });
		};
	}
	root.querySelectorAll<HTMLElement>(".g-filter-folder").forEach((el) => {
		el.onclick = () => {
			const fid = el.dataset.fid ?? "";
			selectedFolderId = selectedFolderId === fid ? "" : fid;
			selectedSource = "";
			render();
		};
	});
	root.querySelectorAll<HTMLElement>(".g-filter-source").forEach((el) => {
		el.onclick = () => {
			const sid = el.dataset.sid ?? "";
			selectedSource = selectedSource === sid ? "" : sid;
			selectedFolderId = "";
			render();
		};
	});
	root.querySelectorAll<HTMLButtonElement>(".g-del-folder").forEach((btn) => {
		btn.onclick = () => {
			void organizeSources({ action: "delete-folder", id: btn.dataset.fid });
		};
	});
	root.querySelectorAll<HTMLSelectElement>(".g-move-source").forEach((sel) => {
		sel.onchange = () => {
			void organizeSources({
				action: "move",
				kind: "source",
				id: sel.dataset.sid,
				parentId: sel.value || null,
			});
		};
	});
	root.querySelectorAll<HTMLButtonElement>(".g-del-src-preserve").forEach((btn) => {
		btn.onclick = () => void deleteSource(btn.dataset.sid!, "preserve-graph");
	});
	root.querySelectorAll<HTMLButtonElement>(".g-del-src-all").forEach((btn) => {
		btn.onclick = () => void deleteSource(btn.dataset.sid!, "delete-nodes");
	});

	attachCanvasInteractions();
	notifySizeChanged(app);
}

render();
