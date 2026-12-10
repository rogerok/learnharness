import { BASE_CSS, createConnectedApp, escapeHtml, renderSimpleMarkdown } from "./shared.ts";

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

interface SnapshotPayload {
	snapshot?: {
		nodes: GraphNodeItem[];
		propositions: GraphNodeItem[];
		edges: Array<{ from: string; to: string }>;
		chains: GraphChainItem[];
		sessions: Record<string, string>;
		fileSources: Record<string, string>;
		nodeSessions: Record<string, string[]>;
		positions?: Record<string, { x: number; y: number }>;
	};
	query?: string;
	sourceId?: string;
}

const EXTRA_CSS = `
.lh-layout {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}
@media (min-width: 720px) {
  .lh-layout { grid-template-columns: 1.5fr 1fr; }
}
.lh-canvas {
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
  height: 400px;
  overflow: hidden;
  position: relative;
}
.lh-inspector {
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
  padding: 12px;
  max-height: 400px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.lh-list-item {
  padding: 7px 9px;
  border: 1px solid var(--lh-border);
  border-radius: 6px;
  background: var(--lh-bg);
  cursor: pointer;
}
.lh-list-item.active { border-color: var(--lh-accent); }
`;

const style = document.createElement("style");
style.textContent = BASE_CSS + EXTRA_CSS;
document.head.appendChild(style);

const root = document.getElementById("root")!;
let payload: SnapshotPayload | null = null;
let searchQuery = "";
let selectedSource = "";
let selectedNodeId: string | null = null;
let loading = false;
let errorMsg = "";

const app = createConnectedApp("LearnHarness Knowledge Graph", () => {
	if (!payload) void loadGraph();
});

app.ontoolresult = (result) => {
	const sc = (result as { structuredContent?: unknown })?.structuredContent as SnapshotPayload | undefined;
	if (!sc?.snapshot) return;
	payload = sc;
	searchQuery = sc.query ?? searchQuery;
	selectedSource = sc.sourceId ?? selectedSource;
	render();
};

async function loadGraph(): Promise<void> {
	loading = true;
	errorMsg = "";
	render();
	try {
		const res = await app.callServerTool({
			name: "graph_view",
			arguments: {
				...(searchQuery.trim() ? { query: searchQuery.trim() } : {}),
				...(selectedSource ? { sourceId: selectedSource } : {}),
			},
		});
		const sc = (res as { structuredContent?: unknown })?.structuredContent as SnapshotPayload | undefined;
		if (sc?.snapshot) payload = sc;
	} catch (err) {
		errorMsg = err instanceof Error ? err.message : String(err);
	} finally {
		loading = false;
		render();
	}
}

async function deleteSelectedNode(nodeId: string): Promise<void> {
	loading = true;
	try {
		await app.callServerTool({ name: "graph_delete_node", arguments: { nodeId } });
		selectedNodeId = null;
		await loadGraph();
	} catch (err) {
		errorMsg = err instanceof Error ? err.message : String(err);
		loading = false;
		render();
	}
}

function renderGraphSvg(
	nodes: GraphNodeItem[],
	edges: Array<{ from: string; to: string }>,
	positions: Record<string, { x: number; y: number }>,
): string {
	if (nodes.length === 0) {
		return `<div style="padding:16px" class="lh-muted">No propositions match the filter.</div>`;
	}
	const coords = new Map<string, { x: number; y: number }>();
	nodes.forEach((n, idx) => {
		const p = positions[n.id];
		if (p) {
			coords.set(n.id, p);
		} else {
			const angle = (2 * Math.PI * idx) / Math.max(nodes.length, 1);
			const r = 160;
			coords.set(n.id, { x: Math.cos(angle) * r, y: Math.sin(angle) * r });
		}
	});
	const xs = [...coords.values()].map((p) => p.x);
	const ys = [...coords.values()].map((p) => p.y);
	const minX = Math.min(...xs) - 90;
	const maxX = Math.max(...xs) + 90;
	const minY = Math.min(...ys) - 60;
	const maxY = Math.max(...ys) + 60;
	const vbW = Math.max(300, maxX - minX);
	const vbH = Math.max(240, maxY - minY);

	const visibleIds = new Set(nodes.map((n) => n.id));
	const edgesSvg = edges
		.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to))
		.map((e) => {
			const a = coords.get(e.from)!;
			const b = coords.get(e.to)!;
			return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="var(--lh-border)" stroke-width="1.8" marker-end="url(#g-arrow)" />`;
		})
		.join("");

	const nodesSvg = nodes
		.map((n) => {
			const p = coords.get(n.id)!;
			const isImp = n.id.startsWith("arg_");
			if (isImp) {
				return `<circle cx="${p.x}" cy="${p.y}" r="5" fill="var(--lh-fg-muted)" />`;
			}
			const isSel = selectedNodeId === n.id;
			const label = n.name.length > 22 ? `${n.name.slice(0, 20)}…` : n.name;
			return `<g class="g-node" data-id="${escapeHtml(n.id)}" style="cursor:pointer" transform="translate(${p.x},${p.y})">
        <circle r="${isSel ? 11 : 8}" fill="${isSel ? "#2563eb" : "var(--lh-bg)"}" stroke="${isSel ? "#2563eb" : "var(--lh-fg)"}" stroke-width="2" />
        <text y="22" text-anchor="middle" fill="var(--lh-fg)" font-size="11" font-weight="600">${escapeHtml(label)}</text>
      </g>`;
		})
		.join("");

	return `<svg width="100%" height="100%" viewBox="${minX} ${minY} ${vbW} ${vbH}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <marker id="g-arrow" markerWidth="7" markerHeight="5" refX="14" refY="2.5" orient="auto">
        <polygon points="0 0, 7 2.5, 0 5" fill="var(--lh-fg-muted)" />
      </marker>
    </defs>
    ${edgesSvg}
    ${nodesSvg}
  </svg>`;
}

function render(): void {
	const snap = payload?.snapshot;
	const allProps = snap?.propositions ?? [];
	const q = searchQuery.trim().toLowerCase();
	const filteredProps = allProps.filter((n) => {
		if (selectedSource && !(snap?.nodeSessions[n.id]?.includes(selectedSource))) return false;
		if (q) {
			const hay = `${n.name}\n${n.statement}\n${n.aliases.join("\n")}`.toLowerCase();
			if (!hay.includes(q)) return false;
		}
		return true;
	});
	const propIds = new Set(filteredProps.map((n) => n.id));
	const visibleImps = (snap?.nodes ?? []).filter((n) => n.id.startsWith("arg_"));
	const canvasNodes = [...filteredProps, ...visibleImps.filter((imp) => {
		const ch = snap?.chains.find((c) => c.id === imp.id);
		return ch && propIds.has(ch.conclusion) && ch.premises.every((p) => propIds.has(p));
	})];

	const sources: Array<{ id: string; label: string }> = [
		...Object.entries(snap?.sessions ?? {}).map(([id, label]) => ({ id, label })),
		...Object.entries(snap?.fileSources ?? {}).map(([id, label]) => ({ id, label })),
	];

	const selectedNode = selectedNodeId ? allProps.find((n) => n.id === selectedNodeId) : undefined;
	const nameOf = new Map(allProps.map((n) => [n.id, n.name]));
	const relatedChains = selectedNode
		? (snap?.chains ?? []).filter((c) => c.conclusion === selectedNode.id || c.premises.includes(selectedNode.id))
		: [];

	root.innerHTML = `
    <div class="lh-card">
      <div class="lh-between">
        <div>
          <h3 class="lh-title">Knowledge Graph</h3>
          <div class="lh-muted">${allProps.length} propositions · ${(snap?.chains ?? []).length} reasoning chains · ${sources.length} sources</div>
        </div>
        <button id="g-refresh" class="lh-btn" ${loading ? "disabled" : ""}>${loading ? "Loading…" : "Refresh"}</button>
      </div>
      <div class="lh-row">
        <input id="g-search" class="lh-input" style="flex:1;min-width:160px" value="${escapeHtml(searchQuery)}" placeholder="Search propositions…">
        <select id="g-source" class="lh-select" style="max-width:240px">
          <option value="">All sources</option>
          ${sources
						.map(
							(s) =>
								`<option value="${escapeHtml(s.id)}" ${selectedSource === s.id ? "selected" : ""}>${escapeHtml(s.label)}</option>`,
						)
						.join("")}
        </select>
      </div>
      ${errorMsg ? `<div class="lh-badge err">${escapeHtml(errorMsg)}</div>` : ""}
      <div class="lh-layout">
        <div class="lh-canvas">${renderGraphSvg(canvasNodes, snap?.edges ?? [], snap?.positions ?? {})}</div>
        <div class="lh-inspector">
          ${
						selectedNode
							? `<div class="lh-between">
                  <span class="lh-badge accent">${escapeHtml(selectedNode.id)}</span>
                  <button id="g-del-node" class="lh-btn danger">Delete</button>
                </div>
                <h4 class="lh-title">${escapeHtml(selectedNode.name)}</h4>
                ${renderSimpleMarkdown(selectedNode.statement)}
                ${
									selectedNode.aliases.length > 0
										? `<div><span class="lh-label">Aliases</span><div class="lh-muted">${selectedNode.aliases.map((a) => escapeHtml(a)).join(" · ")}</div></div>`
										: ""
								}
                ${
									relatedChains.length > 0
										? `<div><span class="lh-label">Reasoning chains</span>
                        ${relatedChains
													.map(
														(c) =>
															`<div class="lh-muted">${c.premises.map((p) => escapeHtml(nameOf.get(p) ?? p)).join(" ∧ ")} ⇒ ${escapeHtml(nameOf.get(c.conclusion) ?? c.conclusion)}</div>`,
													)
													.join("")}
                      </div>`
										: ""
								}
                <button id="g-back" class="lh-btn">Back to list</button>`
							: `<span class="lh-label">Propositions (${filteredProps.length})</span>
                ${filteredProps
									.slice(0, 40)
									.map(
										(n) => `<div class="lh-list-item g-item" data-id="${escapeHtml(n.id)}">
                      <strong>${escapeHtml(n.name)}</strong>
                      <div class="lh-muted">${escapeHtml(n.statement.slice(0, 120))}${n.statement.length > 120 ? "…" : ""}</div>
                    </div>`,
									)
									.join("")}`
					}
        </div>
      </div>
    </div>`;

	document.getElementById("g-refresh")!.onclick = () => void loadGraph();
	const sInput = document.getElementById("g-search") as HTMLInputElement;
	sInput.oninput = () => {
		searchQuery = sInput.value;
		render();
	};
	const srcSelect = document.getElementById("g-source") as HTMLSelectElement;
	srcSelect.onchange = () => {
		selectedSource = srcSelect.value;
		render();
	};
	root.querySelectorAll<HTMLElement>(".g-node, .g-item").forEach((el) => {
		el.onclick = () => {
			selectedNodeId = el.dataset.id ?? null;
			render();
		};
	});
	const back = document.getElementById("g-back");
	if (back) back.onclick = () => {
		selectedNodeId = null;
		render();
	};
	const del = document.getElementById("g-del-node");
	if (del && selectedNode) del.onclick = () => void deleteSelectedNode(selectedNode.id);
}

render();
