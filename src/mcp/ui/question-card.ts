import { BASE_CSS, createConnectedApp, escapeHtml, renderSimpleMarkdown } from "./shared.ts";

interface OptionItem {
	index: number;
	letter?: string;
	label: string;
	value: string;
}

interface QuestionPayload {
	sessionId: string;
	questionId: string;
	tool: "probe" | "recall" | "quiz" | "explain";
	phase: "probe" | "teach";
	nodeId?: string;
	questionType?: "predict" | "check";
	needsReveal?: boolean;
	kind: "quiz" | "explain";
	mode: "single-select" | "multi-select" | "text";
	question: string;
	details?: string;
	options?: OptionItem[];
	status: "pending" | "answered";
	correct?: boolean;
	correctIndices?: number[];
	explanation?: string;
	committedAnswer?: string;
	answer?: Record<string, unknown>;
}

const EXTRA_CSS = `
.lh-options { display: flex; flex-direction: column; gap: 6px; }
.lh-opt {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
  cursor: pointer;
}
.lh-opt input { margin-top: 4px; flex-shrink: 0; }
.lh-opt-inner { display: flex; align-items: baseline; gap: 6px; flex: 1; min-width: 0; }
.lh-opt-letter { font-weight: 600; flex-shrink: 0; }
.lh-opt-text { flex: 1; min-width: 0; }
.lh-opt.selected {
  border-color: var(--lh-accent);
  background: rgba(37, 99, 235, 0.08);
}
.lh-opt.correct { border-color: var(--lh-ok); background: var(--lh-ok-bg); }
.lh-opt.wrong { border-color: var(--lh-err); background: var(--lh-err-bg); }
.lh-slider-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.lh-stop-btn {
  padding: 4px 9px;
  border-radius: 6px;
  border: 1px solid var(--lh-border);
  background: var(--lh-bg-2);
  color: var(--lh-fg);
  font-size: 12px;
  cursor: pointer;
}
.lh-stop-btn.active {
  background: var(--lh-accent);
  border-color: var(--lh-accent);
  color: #fff;
}
.lh-reveal-box {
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
const CONFIDENCE_STOPS = [0, 30, 50, 70, 90, 100];

let state: QuestionPayload | null = null;
let revealed = false;
let selectedValues = new Set<string>();
let dontKnow = false;
let textAnswer = "";
let thinking = "";
let readingThinking = "";
let confidence = 50;
let submitting = false;
let errorMsg = "";

const app = createConnectedApp("LearnHarness Question Card");

app.ontoolresult = (result) => {
	const sc = (result as { structuredContent?: unknown })?.structuredContent as QuestionPayload | undefined;
	if (!sc || !sc.questionId) return;
	const isSame = state?.questionId === sc.questionId;
	state = sc;
	if (!isSame) {
		revealed = !sc.needsReveal;
		selectedValues = new Set();
		dontKnow = false;
		textAnswer = "";
		thinking = "";
		readingThinking = "";
		confidence = 50;
		errorMsg = "";
	}
	render();
};

function render(): void {
	if (!state) {
		root.innerHTML = `<div class="lh-card"><div class="lh-muted">Waiting for question…</div></div>`;
		return;
	}
	const s = state;
	const titleLabel =
		s.tool === "probe" ? "Probe" : s.tool === "recall" ? "Recall" : s.questionType === "predict" ? "Predict" : "Check";

	if (s.status === "pending" && !revealed) {
		root.innerHTML = `
      <div class="lh-card">
        <div class="lh-between">
          <div class="lh-row">
            <span class="lh-badge accent">${escapeHtml(titleLabel)}</span>
            ${s.nodeId ? `<span class="lh-badge">${escapeHtml(s.nodeId)}</span>` : ""}
          </div>
          <span class="lh-muted">Paused until you are ready</span>
        </div>
        <div>
          <label class="lh-label" for="lh-reading">Thoughts while reading (optional)</label>
          <textarea id="lh-reading" class="lh-textarea" placeholder="Jot down questions or reactions while reading…">${escapeHtml(readingThinking)}</textarea>
        </div>
        <div class="lh-row">
          <button id="lh-open-check" class="lh-btn primary">Check your understanding</button>
        </div>
      </div>`;
		const rt = document.getElementById("lh-reading") as HTMLTextAreaElement;
		rt.oninput = () => {
			readingThinking = rt.value;
		};
		document.getElementById("lh-open-check")!.onclick = () => {
			revealed = true;
			render();
		};
		return;
	}

	const isAnswered = s.status === "answered";
	const optsHtml =
		s.mode === "text"
			? `<div>
          <label class="lh-label" for="lh-text-answer">Your answer &amp; reasoning</label>
          <textarea id="lh-text-answer" class="lh-textarea" ${isAnswered ? "disabled" : ""} placeholder="Explain in your own words…">${escapeHtml(textAnswer)}</textarea>
        </div>`
			: `<div class="lh-options">
          ${(s.options ?? [])
						.map((opt) => {
							const isSel = selectedValues.has(opt.value);
							const isCorrectOpt = isAnswered && s.correctIndices?.includes(opt.index);
							const cls = [
								"lh-opt",
								isSel ? "selected" : "",
								isAnswered && isCorrectOpt ? "correct" : "",
								isAnswered && isSel && s.correct === false && !isCorrectOpt ? "wrong" : "",
							]
								.filter(Boolean)
								.join(" ");
							const inputType = s.mode === "multi-select" ? "checkbox" : "radio";
							return `<label class="${cls}">
                <input type="${inputType}" name="lh-opt" data-val="${escapeHtml(opt.value)}" ${isSel ? "checked" : ""} ${isAnswered ? "disabled" : ""}>
                <div class="lh-opt-inner"><span class="lh-opt-letter">${escapeHtml(opt.letter ?? String(opt.index))}.</span><div class="lh-opt-text">${renderSimpleMarkdown(opt.label)}</div></div>
              </label>`;
						})
						.join("")}
          <label class="lh-opt ${dontKnow ? "selected" : ""}">
            <input type="${s.mode === "multi-select" ? "checkbox" : "radio"}" name="lh-opt" id="lh-idk" ${dontKnow ? "checked" : ""} ${isAnswered ? "disabled" : ""}>
            <div>I don't know</div>
          </label>
        </div>`;

	const confidenceHtml =
		s.kind === "quiz" && !dontKnow && !isAnswered
			? `<div>
          <span class="lh-label">Confidence (${confidence}%)</span>
          <div class="lh-slider-row">
            ${CONFIDENCE_STOPS.map(
							(stop) =>
								`<button type="button" class="lh-stop-btn ${confidence === stop ? "active" : ""}" data-conf="${stop}">${stop}%</button>`,
						).join("")}
          </div>
        </div>`
			: "";

	const verdictHtml = isAnswered
		? `<div class="lh-reveal-box">
        <div class="lh-row" style="margin-bottom:6px">
          ${
						s.correct === true
							? `<span class="lh-badge ok">Correct</span>`
							: s.correct === false
								? `<span class="lh-badge err">Incorrect</span>`
								: `<span class="lh-badge accent">Submitted</span>`
					}
        </div>
        ${s.explanation ? `<div><span class="lh-label">Explanation</span>${renderSimpleMarkdown(s.explanation)}</div>` : ""}
        ${s.committedAnswer ? `<div><span class="lh-label">Reference answer</span>${renderSimpleMarkdown(s.committedAnswer)}</div>` : ""}
      </div>`
		: "";

	root.innerHTML = `
    <div class="lh-card">
      <div class="lh-between">
        <div class="lh-row">
          <span class="lh-badge accent">${escapeHtml(titleLabel)}</span>
          ${s.nodeId ? `<span class="lh-badge">${escapeHtml(s.nodeId)}</span>` : ""}
        </div>
        <span class="lh-muted">${s.mode === "multi-select" ? "Select all that apply" : s.mode === "single-select" ? "Select one" : "Free response"}</span>
      </div>
      ${renderSimpleMarkdown(s.question)}
      ${s.details ? `<div class="lh-muted">${renderSimpleMarkdown(s.details)}</div>` : ""}
      ${optsHtml}
      ${confidenceHtml}
      ${
				!isAnswered
					? `<div>
          <label class="lh-label" for="lh-thinking">Think out loud (optional)</label>
          <textarea id="lh-thinking" class="lh-textarea" placeholder="Share how you reasoned about this or where you feel unsure…">${escapeHtml(thinking)}</textarea>
        </div>`
					: ""
			}
      ${errorMsg ? `<div class="lh-badge err">${escapeHtml(errorMsg)}</div>` : ""}
      ${
				!isAnswered
					? `<div class="lh-between">
          <button id="lh-skip" class="lh-btn" ${submitting ? "disabled" : ""}>Skip</button>
          <button id="lh-submit" class="lh-btn primary" ${submitting ? "disabled" : ""}>${submitting ? "Submitting…" : "Submit answer"}</button>
        </div>`
					: ""
			}
      ${verdictHtml}
    </div>`;

	if (!isAnswered) {
		if (s.mode === "text") {
			const ta = document.getElementById("lh-text-answer") as HTMLTextAreaElement;
			ta.oninput = () => {
				textAnswer = ta.value;
			};
		} else {
			root.querySelectorAll<HTMLInputElement>("input[data-val]").forEach((inp) => {
				inp.onchange = () => {
					const v = inp.dataset.val!;
					dontKnow = false;
					if (s.mode === "single-select") {
						selectedValues = new Set([v]);
					} else {
						if (inp.checked) selectedValues.add(v);
						else selectedValues.delete(v);
					}
					render();
				};
			});
			const idk = document.getElementById("lh-idk") as HTMLInputElement | null;
			if (idk) {
				idk.onchange = () => {
					dontKnow = idk.checked;
					if (dontKnow) selectedValues.clear();
					render();
				};
			}
			root.querySelectorAll<HTMLButtonElement>("button[data-conf]").forEach((btn) => {
				btn.onclick = () => {
					confidence = Number(btn.dataset.conf);
					render();
				};
			});
		}
		const th = document.getElementById("lh-thinking") as HTMLTextAreaElement;
		th.oninput = () => {
			thinking = th.value;
		};
		document.getElementById("lh-submit")!.onclick = () => void submit(false);
		document.getElementById("lh-skip")!.onclick = () => void submit(true);
	}
}

async function submit(dismissed: boolean): Promise<void> {
	if (!state || submitting) return;
	if (!dismissed) {
		if (state.mode === "text" && !textAnswer.trim()) {
			errorMsg = "Please enter your answer (or click Skip).";
			render();
			return;
		}
		if (state.mode !== "text" && !dontKnow && selectedValues.size === 0) {
			errorMsg = "Select an option or 'I don't know'.";
			render();
			return;
		}
	}
	submitting = true;
	errorMsg = "";
	render();
	try {
		const args: Record<string, unknown> = {
			sessionId: state.sessionId,
			questionId: state.questionId,
			...(dismissed ? { dismissed: true } : {}),
			...(!dismissed && state.mode === "text" ? { text: textAnswer.trim() } : {}),
			...(!dismissed && state.mode !== "text" ? { values: [...selectedValues], dontKnow } : {}),
			...(!dismissed && state.kind === "quiz" && !dontKnow ? { confidence } : {}),
			...(thinking.trim() ? { thinking: thinking.trim() } : {}),
			...(readingThinking.trim() ? { readingThinking: readingThinking.trim() } : {}),
		};
		const res = await app.callServerTool({ name: "submit_answer", arguments: args });
		const sc = (res as { structuredContent?: unknown })?.structuredContent as Partial<QuestionPayload> | undefined;
		if (sc && state) {
			state = { ...state, ...sc, status: "answered" };
		}
		const summary = JSON.stringify(sc?.answer ?? args);
		await app.sendMessage({
			role: "user",
			content: [{ type: "text", text: `Learner submitted answer for ${state.tool} (${state.questionId}): ${summary}` }],
		});
	} catch (err) {
		errorMsg = err instanceof Error ? err.message : String(err);
	} finally {
		submitting = false;
		render();
	}
}

render();
