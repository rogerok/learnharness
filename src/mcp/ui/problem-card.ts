import { BASE_CSS, createConnectedApp, escapeHtml, renderSimpleMarkdown } from "./shared.ts";

interface AttemptEntry {
	at: string;
	thinking: string;
	claimedAnswer?: string;
}

interface ProblemPayload {
	sessionId: string;
	problemId: string;
	status: "active" | "concluded";
	mode: "recall" | "discrimination" | "composition";
	statement: string;
	attempts?: AttemptEntry[];
	outcome?: string;
	verdict?: string;
	rung?: string | null;
	missClass?: string | null;
	retest?: boolean;
	modelSolution?: string;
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
`;

const style = document.createElement("style");
style.textContent = BASE_CSS + EXTRA_CSS;
document.head.appendChild(style);

const root = document.getElementById("root")!;
let state: ProblemPayload | null = null;
let thinking = "";
let claimedAnswer = "";
let busy = false;
let errorMsg = "";

const app = createConnectedApp("LearnHarness Problem Card");

app.ontoolresult = (result) => {
	const sc = (result as { structuredContent?: unknown })?.structuredContent as ProblemPayload | undefined;
	if (!sc || !sc.problemId) return;
	const same = state?.problemId === sc.problemId;
	state = sc;
	if (!same) {
		thinking = "";
		claimedAnswer = "";
		errorMsg = "";
	}
	render();
};

function render(): void {
	if (!state) {
		root.innerHTML = `<div class="lh-card"><div class="lh-muted">Waiting for practice problem…</div></div>`;
		return;
	}
	const s = state;
	const attemptsHtml = (s.attempts ?? []).length
		? `<div style="display:flex;flex-direction:column;gap:6px;">
        <span class="lh-label">Your trace (${s.attempts!.length})</span>
        ${s.attempts!
					.map(
						(a, idx) => `<div class="lh-attempt">
            <div class="lh-muted">#${idx + 1}${a.claimedAnswer ? ` · Claimed: ${escapeHtml(a.claimedAnswer)}` : ""}</div>
            ${renderSimpleMarkdown(a.thinking)}
          </div>`,
					)
					.join("")}
      </div>`
		: "";

	if (s.status === "concluded") {
		root.innerHTML = `
      <div class="lh-card">
        <div class="lh-between">
          <div class="lh-row">
            <span class="lh-badge ok">Concluded · ${escapeHtml(s.outcome ?? "")}</span>
            <span class="lh-badge">${escapeHtml(s.mode)}</span>
            ${s.rung ? `<span class="lh-badge">${escapeHtml(s.rung)}</span>` : ""}
            ${s.retest ? `<span class="lh-badge warn">Retest queued</span>` : ""}
          </div>
        </div>
        ${renderSimpleMarkdown(s.statement)}
        ${attemptsHtml}
        <div class="lh-solution">
          <span class="lh-label">Verdict</span>
          ${renderSimpleMarkdown(s.verdict ?? "")}
        </div>
        ${
					s.modelSolution
						? `<div class="lh-solution">
            <span class="lh-label">Model Solution</span>
            ${renderSimpleMarkdown(s.modelSolution)}
          </div>`
						: ""
				}
        <div class="lh-row">
          <button id="lh-next-prob" class="lh-btn primary">Next problem</button>
        </div>
      </div>`;
		document.getElementById("lh-next-prob")!.onclick = async () => {
			await app.sendMessage({ role: "user", content: [{ type: "text", text: "Next problem" }] });
		};
		return;
	}

	root.innerHTML = `
    <div class="lh-card">
      <div class="lh-between">
        <div class="lh-row">
          <span class="lh-badge accent">Practice · ${escapeHtml(s.mode)}</span>
        </div>
        <span class="lh-muted">Active problem</span>
      </div>
      ${renderSimpleMarkdown(s.statement)}
      ${attemptsHtml}
      <div>
        <label class="lh-label" for="lh-prob-think">Think out loud / working steps</label>
        <textarea id="lh-prob-think" class="lh-textarea" placeholder="Write your reasoning, partial steps, or where you feel stuck…">${escapeHtml(thinking)}</textarea>
      </div>
      <div>
        <label class="lh-label" for="lh-prob-claim">Final answer claim (optional — leave blank if asking for a nudge)</label>
        <input id="lh-prob-claim" class="lh-input" value="${escapeHtml(claimedAnswer)}" placeholder="e.g. 42, or leave blank for a hint">
      </div>
      ${errorMsg ? `<div class="lh-badge err">${escapeHtml(errorMsg)}</div>` : ""}
      <div class="lh-between">
        <button id="lh-surrender" class="lh-btn danger" ${busy ? "disabled" : ""}>Give up &amp; show solution</button>
        <div class="lh-row">
          <button id="lh-hint" class="lh-btn" ${busy ? "disabled" : ""}>Share thinking / Ask hint</button>
          <button id="lh-claim" class="lh-btn primary" ${busy ? "disabled" : ""}>Submit answer</button>
        </div>
      </div>
    </div>`;

	const th = document.getElementById("lh-prob-think") as HTMLTextAreaElement;
	th.oninput = () => {
		thinking = th.value;
	};
	const cl = document.getElementById("lh-prob-claim") as HTMLInputElement;
	cl.oninput = () => {
		claimedAnswer = cl.value;
	};
	document.getElementById("lh-hint")!.onclick = () => void sendAttempt(false);
	document.getElementById("lh-claim")!.onclick = () => void sendAttempt(true);
	document.getElementById("lh-surrender")!.onclick = () => void surrender();
}

async function sendAttempt(isClaim: boolean): Promise<void> {
	if (!state || busy) return;
	const t = thinking.trim() || (isClaim && claimedAnswer.trim() ? claimedAnswer.trim() : "");
	if (!t) {
		errorMsg = "Write your thinking or answer before sending.";
		render();
		return;
	}
	busy = true;
	errorMsg = "";
	render();
	try {
		const res = await app.callServerTool({
			name: "submit_attempt",
			arguments: {
				sessionId: state.sessionId,
				thinking: t,
				...(isClaim && claimedAnswer.trim() ? { claimedAnswer: claimedAnswer.trim() } : {}),
			},
		});
		const sc = (res as { structuredContent?: unknown })?.structuredContent as ProblemPayload | undefined;
		if (sc) state = sc;
		const msg = isClaim
			? `Your thinking (claimed answer: ${claimedAnswer.trim() || "see below"}):\n${t}`
			: `Your thinking (working / hint request):\n${t}`;
		thinking = "";
		claimedAnswer = "";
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
	busy = true;
	render();
	try {
		await app.sendMessage({
			role: "user",
			content: [{ type: "text", text: "I surrender this problem — please conclude it and reveal the model solution." }],
		});
	} finally {
		busy = false;
		render();
	}
}

render();
