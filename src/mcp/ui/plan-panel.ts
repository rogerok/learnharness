import { BASE_CSS, createConnectedApp, escapeHtml } from "./shared.ts";

interface PlanNodeItem {
	id: string;
	title: string;
	status?: "visited" | "current" | "upcoming";
}

interface PlanEdgeItem {
	from: string;
	to: string;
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
}

const EXTRA_CSS = `
.lh-dag-wrap {
  width: 100%;
  overflow: auto;
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
  padding: 12px;
}
.lh-legend { display: flex; gap: 10px; font-size: 12px; color: var(--lh-fg-muted); }
.lh-dot { width: 9px; height: 9px; border-radius: 999px; display: inline-block; margin-right: 4px; }
`;

const style = document.createElement("style");
style.textContent = BASE_CSS + EXTRA_CSS;
document.head.appendChild(style);

const root = document.getElementById("root")!;
let currentPlan: PlanPayload | null = null;
let statusMessage = "";

const app = createConnectedApp("LearnHarness Lesson Plan", () => {
	if (!currentPlan) void refreshFromLatestSession();
});

app.ontoolresult = (result) => {
	const sc = (result as { structuredContent?: unknown })?.structuredContent as Record<string, unknown> | undefined;
	if (!sc) return;
	if (sc.tree && typeof sc.tree === "object") {
		currentPlan = sc as unknown as PlanPayload;
		render();
	} else if (sc.plan && typeof sc.plan === "object") {
		const p = sc.plan as { version: number; nodes: PlanNodeItem[]; edges: PlanEdgeItem[] };
		currentPlan = {
			sessionId: sc.sessionId as string | undefined,
			title: sc.title as string | undefined,
			tree: p,
			nodes: p.nodes,
		};
		render();
	}
};

async function refreshFromLatestSession(): Promise<void> {
	try {
		if (currentPlan?.sessionId) {
			const res = await app.callServerTool({
				name: "session_status",
				arguments: { sessionId: currentPlan.sessionId },
			});
			const sc = (res as { structuredContent?: unknown })?.structuredContent as {
				sessionId?: string;
				title?: string;
				plan?: { version: number; current: string | null; nodes: PlanNodeItem[]; edges: PlanEdgeItem[] };
			} | undefined;
			if (sc?.plan) {
				currentPlan = {
					sessionId: sc.sessionId,
					title: sc.title,
					tree: { version: sc.plan.version, nodes: sc.plan.nodes, edges: sc.plan.edges },
					nodes: sc.plan.nodes,
					current: sc.plan.current,
				};
				statusMessage = "";
			}
		} else {
			const listRes = await app.callServerTool({
				name: "session_list",
				arguments: { kind: "teaching", limit: 1 },
			});
			const sc = (listRes as { structuredContent?: unknown })?.structuredContent as {
				sessions?: Array<{ id: string }>;
			} | undefined;
			const firstId = sc?.sessions?.[0]?.id;
			if (firstId) {
				currentPlan = { sessionId: firstId };
				await refreshFromLatestSession();
				return;
			}
			statusMessage = "No active teaching session plan yet.";
		}
	} catch (err) {
		statusMessage = err instanceof Error ? err.message : String(err);
	}
	render();
}

function renderDagSvg(nodes: PlanNodeItem[], edges: PlanEdgeItem[]): string {
	if (nodes.length === 0) return `<div class="lh-muted">Empty plan</div>`;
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
	const levels = new Map<number, PlanNodeItem[]>();
	for (const n of nodes) {
		const d = depth.get(n.id) ?? 0;
		const arr = levels.get(d) ?? [];
		arr.push(n);
		levels.set(d, arr);
	}

	const nodeW = 190;
	const nodeH = 44;
	const gapX = 28;
	const gapY = 44;
	const sortedLevels = [...levels.keys()].sort((a, b) => a - b);
	const maxCols = Math.max(...sortedLevels.map((l) => levels.get(l)!.length), 1);
	const totalW = Math.max(320, maxCols * (nodeW + gapX) + 20);
	const totalH = Math.max(140, sortedLevels.length * (nodeH + gapY) + 20);

	const pos = new Map<string, { x: number; y: number }>();
	for (let li = 0; li < sortedLevels.length; li++) {
		const row = levels.get(sortedLevels[li]!)!;
		const rowW = row.length * nodeW + (row.length - 1) * gapX;
		const startX = (totalW - rowW) / 2;
		const y = 16 + li * (nodeH + gapY);
		row.forEach((n, ci) => {
			pos.set(n.id, { x: startX + ci * (nodeW + gapX), y });
		});
	}

	const edgesSvg = edges
		.map((e) => {
			const a = pos.get(e.from);
			const b = pos.get(e.to);
			if (!a || !b) return "";
			const x1 = a.x + nodeW / 2;
			const y1 = a.y + nodeH;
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
			const stroke = status === "current" ? "#2563eb" : status === "visited" ? "#16a34a" : "var(--lh-border)";
			const fill =
				status === "current"
					? "rgba(37,99,235,0.14)"
					: status === "visited"
						? "rgba(22,163,74,0.10)"
						: "var(--lh-bg)";
			const label = n.title.length > 26 ? `${n.title.slice(0, 24)}…` : n.title;
			return `<g transform="translate(${p.x},${p.y})">
        <rect width="${nodeW}" height="${nodeH}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${status === "current" ? 2.5 : 1.5}" />
        <text x="${nodeW / 2}" y="19" text-anchor="middle" fill="var(--lh-fg)" font-size="12" font-weight="600">${escapeHtml(label)}</text>
        <text x="${nodeW / 2}" y="35" text-anchor="middle" fill="var(--lh-fg-muted)" font-size="10">${escapeHtml(n.id)}</text>
      </g>`;
		})
		.join("");

	return `<svg width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <marker id="lh-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
        <polygon points="0 0, 8 3, 0 6" fill="var(--lh-fg-muted)" />
      </marker>
    </defs>
    ${edgesSvg}
    ${nodesSvg}
  </svg>`;
}

function render(): void {
	const rawNodes = currentPlan?.nodes ?? currentPlan?.tree?.nodes ?? [];
	const visitedSet = new Set(currentPlan?.visited ?? []);
	const nodes: PlanNodeItem[] = rawNodes.map((n) => ({
		...n,
		status: n.status ?? (currentPlan?.current === n.id ? "current" : visitedSet.has(n.id) ? "visited" : "upcoming"),
	}));
	const edges = currentPlan?.tree?.edges ?? [];

	root.innerHTML = `
    <div class="lh-card">
      <div class="lh-between">
        <div>
          <h3 class="lh-title">${escapeHtml(currentPlan?.title || "Lesson Plan")}</h3>
          <div class="lh-legend">
            <span><span class="lh-dot" style="background:#16a34a"></span>Visited</span>
            <span><span class="lh-dot" style="background:#2563eb"></span>Current</span>
            <span><span class="lh-dot" style="background:#94a3b8"></span>Upcoming</span>
          </div>
        </div>
        <button id="lh-plan-refresh" class="lh-btn">Refresh</button>
      </div>
      ${statusMessage ? `<div class="lh-muted">${escapeHtml(statusMessage)}</div>` : ""}
      <div class="lh-dag-wrap">${renderDagSvg(nodes, edges)}</div>
    </div>`;

	document.getElementById("lh-plan-refresh")!.onclick = () => void refreshFromLatestSession();
}

render();
