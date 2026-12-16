import { CONFIDENCE_STOPS, DEFAULT_CONFIDENCE_INDEX } from "../../core/question-core.ts";
import { detectUiLang, formatPracticeAttemptMessage, stringsFor } from "./i18n.ts";
import { renderMarkdownAndMath } from "./markdown.ts";
import { BASE_CSS, createConnectedApp, escapeHtml, notifySizeChanged } from "./shared.ts";

interface AttemptEntry {
	at: string;
	thinking: string;
	claimedAnswer?: string;
	confidence?: number;
}

interface TargetName {
	id: string;
	name: string;
}

interface CognitiveDeltaItem {
	nodeId: string;
	name: string;
	rating: number;
	masteryBefore: number;
	masteryAfter: number;
	stabilityAfter: number;
	intervalDays: number;
	fireCredits?: Array<{ nodeId: string; credit: number }>;
	suspectedWeakPrerequisites?: Array<{ nodeId: string; name: string }>;
}

interface ProblemPayload {
	sessionId: string;
	problemId: string;
	status: "active" | "concluded";
	mode: "recall" | "discrimination" | "composition";
	statement: string;
	target?: string[];
	targetNames?: TargetName[];
	attempts?: AttemptEntry[];
	outcome?: string;
	verdict?: string;
	rung?: string | null;
	missClass?: string | null;
	retest?: boolean;
	confidence?: number;
	modelSolution?: string;
	cognitiveDeltas?: CognitiveDeltaItem[];
}

const EXTRA_CSS = `
.lh-attempt {
  padding: 8px 10px;
  border-left: 3px solid var(--lh-border);
  background: var(--lh-bg-2);
  border-radius: 6px;
  font-size: 13px;
}
.lh-solution {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--lh-border);
  background: var(--lh-bg-2);
}
.lh-targets {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.lh-conf-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--lh-fg-muted);
}
.lh-conf-row input[type="range"] { flex: 1; }
.lh-cog-box {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--lh-border);
  background: var(--lh-bg-2);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12.5px;
}
`;

const style = document.createElement("style");
style.textContent = BASE_CSS + EXTRA_CSS;
document.head.appendChild(style);

const root = document.getElementById("root")!;
let state: ProblemPayload | null = null;
let streamingStatement: string | null = null;
let toolErrorMsg = "";
let thinking = "";
let claimedAnswer = "";
let confidenceIdx = DEFAULT_CONFIDENCE_INDEX;
let busy = false;
let errorMsg = "";
let appReady = false;
let syncing = false;

function handleToolInput(params: unknown): void {
	const args = (params as { arguments?: Record<string, unknown> })?.arguments;
	if (!args || state) return;
	if (typeof args.statement === "string" && args.statement.trim()) {
		streamingStatement = args.statement;
		render();
	}
}

function handleToolResult(result: unknown): void {
	const res = result as {
		isError?: boolean;
		content?: Array<{ type?: string; text?: string }>;
		structuredContent?: unknown;
	};
	if (res?.isError) {
		toolErrorMsg = res.content?.find((c) => c.type === "text")?.text ?? "Tool error";
		streamingStatement = null;
		render();
		return;
	}
	const sc = res?.structuredContent as ProblemPayload | undefined;
	if (!sc || !sc.problemId) return;
	toolErrorMsg = "";
	streamingStatement = null;
	const same = state?.problemId === sc.problemId;
	state = sc;
	if (!same) {
		thinking = "";
		claimedAnswer = "";
		confidenceIdx = DEFAULT_CONFIDENCE_INDEX;
		errorMsg = "";
	}
	render();
	if (appReady && state.status === "active") {
		void syncFromServer();
	}
}

const app = createConnectedApp("LearnHarness Problem Card", {
	onToolInput: handleToolInput,
	onToolResult: handleToolResult,
	onReady: () => {
		appReady = true;
		if (state?.status === "active") {
			void syncFromServer();
		}
	},
});

async function syncFromServer(): Promise<void> {
	if (!appReady || !state || state.status !== "active" || syncing) return;
	syncing = true;
	try {
		const res = await app.callServerTool({
			name: "session_get_item",
			arguments: { sessionId: state.sessionId, problemId: state.problemId },
		});
		const sc = (res as { structuredContent?: unknown })?.structuredContent as ProblemPayload | undefined;
		if (sc && sc.problemId === state.problemId) {
			const changed =
				sc.status !== state.status ||
				(sc.attempts?.length ?? 0) !== (state.attempts?.length ?? 0);
			if (changed) {
				state = sc;
				render();
			}
		}
	} catch {
		// Ignore transient sync errors
	} finally {
		syncing = false;
	}
}

window.addEventListener("focus", () => {
	if (state?.status === "active") void syncFromServer();
});
document.addEventListener("visibilitychange", () => {
	if (document.visibilityState === "visible" && state?.status === "active") {
		void syncFromServer();
	}
});

document.addEventListener("keydown", (ev) => {
	if (!state || state.status !== "active" || busy) return;
	if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
		ev.preventDefault();
		if (ev.shiftKey) {
			void sendAttempt(false);
		} else {
			void sendAttempt(true);
		}
	}
});

function outcomeBadgeClass(outcome?: string): string {
	switch (outcome) {
		case "solved":
			return "ok";
		case "solvedWithHints":
			return "warn";
		case "surrendered":
			return "err";
		default:
			return "";
	}
}

function render(): void {
	if (toolErrorMsg) {
		root.innerHTML = `<div class="lh-card"><div class="lh-badge err">${escapeHtml(toolErrorMsg)}</div></div>`;
		notifySizeChanged(app);
		return;
	}
	if (!state) {
		const lang = detectUiLang(streamingStatement ?? undefined);
		const t = stringsFor(lang);
		root.innerHTML = streamingStatement
			? `<div class="lh-card"><div class="lh-muted">${escapeHtml(t.waitingProblem)}</div>${renderMarkdownAndMath(streamingStatement)}</div>`
			: `<div class="lh-card"><div class="lh-muted">${escapeHtml(t.waitingProblem)}</div></div>`;
		notifySizeChanged(app);
		return;
	}

	const s = state;
	const lang = detectUiLang(s.statement);
	const t = stringsFor(lang);

	const attemptsHtml = (s.attempts ?? []).length
		? `<div style="display:flex;flex-direction:column;gap:6px;">
        <span class="lh-label">${escapeHtml(t.yourTrace(s.attempts!.length))}</span>
        ${s.attempts!
					.map(
						(a, idx) => `<div class="lh-attempt">
            <div class="lh-muted">#${idx + 1}${a.claimedAnswer ? ` · ${escapeHtml(t.claimedPrefix)}: ${escapeHtml(a.claimedAnswer)}` : ""}${a.confidence !== undefined ? ` · ${escapeHtml(t.confidenceLabel)}: ${a.confidence}%` : ""}</div>
            ${renderMarkdownAndMath(a.thinking)}
          </div>`,
					)
					.join("")}
      </div>`
		: "";

	const targetsHtml =
		s.status === "concluded" && s.targetNames && s.targetNames.length > 0
			? `<div>
          <span class="lh-label">${escapeHtml(t.targetsLabel)}</span>
          <div class="lh-targets">
            ${s.targetNames.map((tn) => `<span class="lh-badge" title="${escapeHtml(tn.id)}">${escapeHtml(tn.name)}</span>`).join("")}
          </div>
        </div>`
			: "";

	const cogHtml =
		s.status === "concluded" && s.cognitiveDeltas && s.cognitiveDeltas.length > 0
			? `<div class="lh-cog-box">
          <span class="lh-label" style="margin-bottom:0">${escapeHtml(t.cognitiveUpdateLabel)}</span>
          ${s.cognitiveDeltas
						.map((d) => {
							const bktBefore = Math.round(d.masteryBefore * 100);
							const bktAfter = Math.round(d.masteryAfter * 100);
							const fireNote =
								d.fireCredits && d.fireCredits.length > 0
									? ` · +FIRe (${d.fireCredits.length})`
									: "";
							return `<div><strong>${escapeHtml(d.name)}</strong>: BKT ${bktBefore}% → ${bktAfter}% · ${escapeHtml(t.dueInDays(d.intervalDays))}${escapeHtml(fireNote)}</div>`;
						})
						.join("")}
        </div>`
			: "";

	if (s.status === "concluded") {
		const badgeCls = outcomeBadgeClass(s.outcome);
		root.innerHTML = `
      <div class="lh-card">
        <div class="lh-between">
          <div class="lh-row">
            <span class="lh-badge ${badgeCls}">${escapeHtml(t.outcomeLabel(s.outcome ?? ""))}</span>
            <span class="lh-badge">${escapeHtml(s.mode)}</span>
            ${s.rung ? `<span class="lh-badge">${escapeHtml(s.rung)}</span>` : ""}
            ${s.missClass ? `<span class="lh-badge">${escapeHtml(t.missClassLabel(s.missClass))}</span>` : ""}
            ${s.retest ? `<span class="lh-badge warn">${escapeHtml(t.retestQueued)}</span>` : ""}
          </div>
        </div>
        ${renderMarkdownAndMath(s.statement)}
        ${targetsHtml}
        ${cogHtml}
        ${attemptsHtml}
        <div class="lh-solution">
          <span class="lh-label">${escapeHtml(t.verdictLabel)}</span>
          ${renderMarkdownAndMath(s.verdict ?? "")}
        </div>
        ${
					s.modelSolution
						? `<div class="lh-solution">
            <span class="lh-label">${escapeHtml(t.modelSolutionLabel)}</span>
            ${renderMarkdownAndMath(s.modelSolution)}
          </div>`
						: ""
				}
        <div class="lh-row">
          <button id="lh-next-prob" class="lh-btn primary">${escapeHtml(t.nextProblem)}</button>
        </div>
      </div>`;
		document.getElementById("lh-next-prob")!.onclick = async () => {
			await app.sendMessage({ role: "user", content: [{ type: "text", text: t.nextProblemChatMessage }] });
		};
		notifySizeChanged(app);
		return;
	}

	root.innerHTML = `
    <div class="lh-card">
      <div class="lh-between">
        <div class="lh-row">
          <span class="lh-badge accent">${escapeHtml(t.practiceBadge)} · ${escapeHtml(s.mode)}</span>
        </div>
        <span class="lh-muted">${escapeHtml(t.activeProblem)}</span>
      </div>
      ${renderMarkdownAndMath(s.statement)}
      ${attemptsHtml}
      <div>
        <label class="lh-label" for="lh-prob-think">${escapeHtml(t.workStepsLabel)}</label>
        <textarea id="lh-prob-think" class="lh-textarea" placeholder="${escapeHtml(t.workStepsPlaceholder)}">${escapeHtml(thinking)}</textarea>
      </div>
      <div>
        <label class="lh-label" for="lh-prob-claim">${escapeHtml(t.finalAnswerLabel)}</label>
        <input id="lh-prob-claim" class="lh-input" value="${escapeHtml(claimedAnswer)}" placeholder="${escapeHtml(t.finalAnswerPlaceholder)}">
      </div>
      <div class="lh-conf-row">
        <span>${escapeHtml(t.confidenceLabel)}: <strong id="lh-prob-conf-val">${CONFIDENCE_STOPS[confidenceIdx] ?? 50}%</strong> (<span id="lh-prob-conf-hint">${escapeHtml(t.confidenceHint(CONFIDENCE_STOPS[confidenceIdx] ?? 50))}</span>)</span>
        <input id="lh-prob-conf" type="range" min="0" max="${CONFIDENCE_STOPS.length - 1}" step="1" value="${confidenceIdx}">
      </div>
      ${errorMsg ? `<div class="lh-badge err">${escapeHtml(errorMsg)}</div>` : ""}
      <div class="lh-between">
        <button id="lh-surrender" class="lh-btn danger" ${busy ? "disabled" : ""}>${escapeHtml(t.giveUp)}</button>
        <div class="lh-row">
          <button id="lh-hint" class="lh-btn" ${busy ? "disabled" : ""}>${escapeHtml(t.shareThinking)}</button>
          <button id="lh-claim" class="lh-btn primary" ${busy ? "disabled" : ""}>${escapeHtml(t.submitSolution)}</button>
        </div>
      </div>
      <div class="lh-hotkeys">${escapeHtml(t.problemHotkeys)}</div>
    </div>`;

	const th = document.getElementById("lh-prob-think") as HTMLTextAreaElement;
	th.oninput = () => {
		thinking = th.value;
	};
	const cl = document.getElementById("lh-prob-claim") as HTMLInputElement;
	cl.oninput = () => {
		claimedAnswer = cl.value;
	};
	const confInput = document.getElementById("lh-prob-conf") as HTMLInputElement | null;
	if (confInput) {
		confInput.oninput = () => {
			confidenceIdx = Number(confInput.value);
			const pct = CONFIDENCE_STOPS[confidenceIdx] ?? 50;
			const valEl = document.getElementById("lh-prob-conf-val");
			const hintEl = document.getElementById("lh-prob-conf-hint");
			if (valEl) valEl.textContent = `${pct}%`;
			if (hintEl) hintEl.textContent = t.confidenceHint(pct);
		};
	}
	document.getElementById("lh-hint")!.onclick = () => void sendAttempt(false);
	document.getElementById("lh-claim")!.onclick = () => void sendAttempt(true);
	document.getElementById("lh-surrender")!.onclick = () => void surrender();
	notifySizeChanged(app);
}

async function sendAttempt(isClaim: boolean): Promise<void> {
	if (!state || busy) return;
	const lang = detectUiLang(state.statement);
	const t = stringsFor(lang);
	const work = thinking.trim() || (isClaim && claimedAnswer.trim() ? claimedAnswer.trim() : "");
	if (!work) {
		errorMsg = t.errNeedWork;
		render();
		return;
	}
	const confPct = isClaim ? (CONFIDENCE_STOPS[confidenceIdx] ?? 50) : undefined;
	busy = true;
	errorMsg = "";
	render();
	try {
		const res = await app.callServerTool({
			name: "submit_attempt",
			arguments: {
				sessionId: state.sessionId,
				thinking: work,
				...(isClaim && claimedAnswer.trim() ? { claimedAnswer: claimedAnswer.trim() } : {}),
				...(confPct !== undefined ? { confidence: confPct } : {}),
			},
		});
		const sc = (res as { structuredContent?: unknown })?.structuredContent as ProblemPayload | undefined;
		if (sc) state = sc;
		const msg = formatPracticeAttemptMessage({
			lang,
			isClaim,
			thinking: work,
			claimedAnswer: claimedAnswer.trim() || undefined,
			confidence: confPct,
		});
		thinking = "";
		claimedAnswer = "";
		confidenceIdx = DEFAULT_CONFIDENCE_INDEX;
		await app.sendMessage({ role: "user", content: [{ type: "text", text: msg }] });
	} catch (err) {
		errorMsg = err instanceof Error ? err.message : String(err);
	} finally {
		busy = false;
		render();
	}
}

async function surrender(): Promise<void> {
	if (!state || busy) return;
	const lang = detectUiLang(state.statement);
	const t = stringsFor(lang);
	busy = true;
	render();
	try {
		await app.sendMessage({
			role: "user",
			content: [{ type: "text", text: t.surrenderChatMessage }],
		});
	} finally {
		busy = false;
		render();
	}
}

render();
