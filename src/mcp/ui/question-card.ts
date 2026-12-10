import { detectUiLang, formatLearnerAnswerMessage, stringsFor } from "./i18n.ts";
import { renderMarkdownAndMath } from "./markdown.ts";
import { BASE_CSS, createConnectedApp, escapeHtml, notifySizeChanged } from "./shared.ts";

interface OptionItem {
	index: number;
	letter?: string;
	label: string;
	value: string;
	description?: string;
}

interface CompactAnswer {
	kind?: string;
	dontKnow?: boolean;
	dismissed?: boolean;
	answers?: Array<{ label: string; value?: string; index?: number }>;
	other?: string;
	text?: string;
	thinking?: string;
	confidence?: number;
	correct?: boolean;
}

interface QuestionPayload {
	sessionId: string;
	questionId: string;
	tool: "probe" | "recall" | "quiz" | "explain" | "ask_user_question";
	phase: "probe" | "teach";
	nodeId?: string;
	questionType?: "predict" | "check";
	needsReveal?: boolean;
	kind: "quiz" | "explain" | "ask";
	mode: "single-select" | "multi-select" | "text";
	question: string;
	details?: string;
	options?: OptionItem[];
	status: "pending" | "answered";
	correct?: boolean;
	correctIndices?: number[];
	explanation?: string;
	committedAnswer?: string;
	answer?: CompactAnswer;
}

const EXTRA_CSS = `
.lh-options { display: flex; flex-direction: column; gap: 6px; }
.lh-opt {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 9px 11px;
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
  cursor: pointer;
  transition: border-color 0.12s ease, background 0.12s ease;
}
.lh-opt:hover { border-color: var(--lh-accent); }
.lh-opt.selected {
  border-color: var(--lh-accent);
  background: rgba(37, 99, 235, 0.09);
}
.lh-opt.correct { border-color: var(--lh-ok); background: var(--lh-ok-bg); }
.lh-opt.wrong { border-color: var(--lh-err); background: var(--lh-err-bg); }
.lh-opt-key {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  border-radius: 5px;
  border: 1px solid var(--lh-border);
  background: var(--lh-bg);
  font-size: 11px;
  font-weight: 700;
  color: var(--lh-fg-muted);
  margin-top: 1px;
}
.lh-opt.selected .lh-opt-key {
  border-color: var(--lh-accent);
  background: var(--lh-accent);
  color: var(--lh-accent-fg);
}
.lh-opt-body { flex: 1; min-width: 0; }
.lh-opt-desc { font-size: 12px; color: var(--lh-fg-muted); margin-top: 2px; }
.lh-rail-wrap { display: flex; flex-direction: column; gap: 6px; }
.lh-rail {
  position: relative;
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 4px;
  align-items: center;
  padding: 4px;
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
}
.lh-rail-stop {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--lh-fg-muted);
  border-radius: 6px;
  padding: 5px 4px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  text-align: center;
  transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}
.lh-rail-stop:hover { background: var(--lh-bg-3); color: var(--lh-fg); }
.lh-rail-stop.active {
  background: var(--lh-accent);
  color: var(--lh-accent-fg);
  border-color: var(--lh-accent);
}
.lh-answered-box {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--lh-border);
  background: var(--lh-bg-2);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.lh-quote {
  padding: 6px 10px;
  border-left: 3px solid var(--lh-border);
  background: var(--lh-bg);
  border-radius: 0 6px 6px 0;
  font-size: 12.5px;
  color: var(--lh-fg-muted);
}
.lh-details-toggle { cursor: pointer; font-size: 12.5px; font-weight: 600; color: var(--lh-accent); }
`;

const style = document.createElement("style");
style.textContent = BASE_CSS + EXTRA_CSS;
document.head.appendChild(style);

const root = document.getElementById("root")!;
const CONFIDENCE_STOPS = [0, 30, 50, 70, 90, 100];

let state: QuestionPayload | null = null;
let streamingPreview: string | null = null;
let toolErrorMsg = "";
let selectedValues = new Set<string>();
let otherSelected = false;
let otherText = "";
let dontKnow = false;
let textAnswer = "";
let thinking = "";
let confidence = 50;
let submitting = false;
let skipArmed = false;
let errorMsg = "";
let appReady = false;
let syncing = false;

function resetForm(): void {
	selectedValues = new Set();
	otherSelected = false;
	otherText = "";
	dontKnow = false;
	textAnswer = "";
	thinking = "";
	confidence = 50;
	skipArmed = false;
	errorMsg = "";
}

function handleToolInput(params: unknown): void {
	const args = (params as { arguments?: Record<string, unknown> })?.arguments;
	if (!args || state) return;
	if (typeof args.question === "string" && args.question.trim()) {
		streamingPreview = args.question;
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
		const msg = res.content?.find((c) => c.type === "text")?.text ?? "Tool error";
		toolErrorMsg = msg;
		streamingPreview = null;
		render();
		return;
	}
	const sc = res?.structuredContent as QuestionPayload | undefined;
	if (!sc || !sc.questionId) return;
	toolErrorMsg = "";
	streamingPreview = null;
	const isSame = state?.questionId === sc.questionId;
	state = sc;
	if (!isSame) {
		resetForm();
	}
	render();
	if (appReady && state.status === "pending") {
		void syncFromServer();
	}
}

const app = createConnectedApp("LearnHarness Question Card", {
	onToolInput: handleToolInput,
	onToolResult: handleToolResult,
	onReady: () => {
		appReady = true;
		if (state?.status === "pending") {
			void syncFromServer();
		}
	},
});

async function syncFromServer(): Promise<void> {
	if (!appReady || !state || state.status !== "pending" || syncing) return;
	syncing = true;
	try {
		const res = await app.callServerTool({
			name: "session_get_item",
			arguments: { sessionId: state.sessionId, questionId: state.questionId },
		});
		const sc = (res as { structuredContent?: unknown })?.structuredContent as QuestionPayload | undefined;
		if (sc && sc.questionId === state.questionId && sc.status === "answered") {
			state = sc;
			render();
		}
	} catch {
		// Ignore transient hydration failures
	} finally {
		syncing = false;
	}
}

window.addEventListener("focus", () => {
	if (state?.status === "pending") void syncFromServer();
});
document.addEventListener("visibilitychange", () => {
	if (document.visibilityState === "visible" && state?.status === "pending") {
		void syncFromServer();
	}
});

function isTextInputFocused(): boolean {
	const el = document.activeElement;
	if (!el) return false;
	const tag = el.tagName.toLowerCase();
	return tag === "textarea" || tag === "input";
}

document.addEventListener("keydown", (ev) => {
	if (!state || state.status !== "pending" || submitting) return;

	// Cmd/Ctrl+Enter submits from anywhere
	if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
		ev.preventDefault();
		void submit(false);
		return;
	}

	if (ev.key === "Escape") {
		ev.preventDefault();
		if (skipArmed) {
			skipArmed = false;
			void submit(true);
		} else {
			skipArmed = true;
			render();
		}
		return;
	}

	if (isTextInputFocused()) return;

	if (ev.key === "Enter") {
		ev.preventDefault();
		void submit(false);
		return;
	}

	if (state.mode !== "text") {
		const opts = state.options ?? [];
		// 1-9 selection
		if (ev.key >= "1" && ev.key <= "9") {
			const idx = Number(ev.key) - 1;
			if (idx >= 0 && idx < opts.length) {
				ev.preventDefault();
				toggleOptionByValue(opts[idx]!.value);
				return;
			}
		}
		// A-Z selection
		if (ev.key.length === 1 && /^[a-zA-Z]$/.test(ev.key) && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
			const idx = ev.key.toUpperCase().charCodeAt(0) - 65;
			if (idx >= 0 && idx < opts.length) {
				ev.preventDefault();
				toggleOptionByValue(opts[idx]!.value);
				return;
			}
		}
		// 0 or ? for I don't know (quiz only)
		if (state.kind === "quiz" && (ev.key === "0" || ev.key === "?")) {
			ev.preventDefault();
			dontKnow = !dontKnow;
			if (dontKnow) selectedValues.clear();
			skipArmed = false;
			render();
			return;
		}
		// ArrowLeft / ArrowRight for ConfidenceRail
		if (state.kind === "quiz" && !dontKnow && (ev.key === "ArrowLeft" || ev.key === "ArrowRight")) {
			ev.preventDefault();
			const curIdx = CONFIDENCE_STOPS.indexOf(confidence);
			const nextIdx =
				ev.key === "ArrowRight"
					? Math.min(CONFIDENCE_STOPS.length - 1, (curIdx < 0 ? 2 : curIdx) + 1)
					: Math.max(0, (curIdx < 0 ? 2 : curIdx) - 1);
			confidence = CONFIDENCE_STOPS[nextIdx]!;
			render();
		}
	}
});

function toggleOptionByValue(value: string): void {
	if (!state) return;
	skipArmed = false;
	dontKnow = false;
	if (state.mode === "single-select") {
		selectedValues = new Set([value]);
		otherSelected = false;
	} else {
		if (selectedValues.has(value)) selectedValues.delete(value);
		else selectedValues.add(value);
	}
	render();
}

function roleLabel(s: QuestionPayload, lang: ReturnType<typeof detectUiLang>): string {
	const t = stringsFor(lang);
	if (s.tool === "ask_user_question" || s.kind === "ask") return t.roleAsk;
	if (s.tool === "probe") return t.roleProbe;
	if (s.tool === "recall") return t.roleRecall;
	if (s.questionType === "predict") return t.rolePredict;
	return t.roleCheck;
}

function renderAnsweredCard(s: QuestionPayload): void {
	const lang = detectUiLang(s.question);
	const t = stringsFor(lang);
	const ans = s.answer ?? {};
	const isSkipped = ans.dismissed === true;
	const isDontKnow = ans.dontKnow === true;

	let statusBadge = "";
	if (isSkipped) {
		statusBadge = `<span class="lh-badge">${escapeHtml(t.statusSkipped)}</span>`;
	} else if (s.kind === "quiz") {
		if (isDontKnow) {
			statusBadge = `<span class="lh-badge warn">${escapeHtml(t.statusDontKnow)}</span>`;
		} else if (s.correct === true) {
			statusBadge = `<span class="lh-badge ok">${escapeHtml(t.statusCorrect)}</span>`;
		} else if (s.correct === false) {
			statusBadge = `<span class="lh-badge err">${escapeHtml(t.statusIncorrect)}</span>`;
		}
	} else if (s.kind === "ask") {
		statusBadge = `<span class="lh-badge accent">${escapeHtml(t.statusSubmitted)}</span>`;
	}
	// Note: for `explain` / `recall`, intentionally no Correct/Incorrect client chip (model grades in reply).

	const confBadge =
		s.kind === "quiz" && !isSkipped && !isDontKnow && typeof ans.confidence === "number"
			? `<span class="lh-badge">${ans.confidence}%</span>`
			: "";

	let learnerAnswerHtml = "";
	if (!isSkipped) {
		if (s.mode === "text") {
			if (ans.text) {
				learnerAnswerHtml = `<div><span class="lh-label">${escapeHtml(t.yourSelectionLabel)}</span>${renderMarkdownAndMath(ans.text)}</div>`;
			}
		} else if (!isDontKnow) {
			const pickedLabels = (ans.answers ?? []).map((a) => {
				const opt = (s.options ?? []).find((o) => o.index === a.index || o.label === a.label);
				const prefix = opt?.letter ?? (a.index ? String(a.index) : "");
				return prefix ? `<strong>${escapeHtml(prefix)}.</strong> ${renderMarkdownAndMath(a.label, { inline: true })}` : renderMarkdownAndMath(a.label, { inline: true });
			});
			if (ans.other) {
				pickedLabels.push(`${escapeHtml(t.otherOption)} ${renderMarkdownAndMath(ans.other, { inline: true })}`);
			}
			if (pickedLabels.length > 0) {
				learnerAnswerHtml = `<div><span class="lh-label">${escapeHtml(t.yourSelectionLabel)}</span><div>${pickedLabels.join("<br>")}</div></div>`;
			}
		}
	}

	let correctOptionHtml = "";
	if (s.kind === "quiz" && (s.correct === false || isDontKnow || isSkipped) && s.correctIndices?.length) {
		const rightOpts = (s.options ?? []).filter((o) => s.correctIndices?.includes(o.index));
		if (rightOpts.length > 0) {
			correctOptionHtml = `<div><span class="lh-label">${escapeHtml(t.correctOptionLabel)}</span><div>${rightOpts
				.map((o) => `<strong>${escapeHtml(o.letter ?? String(o.index))}.</strong> ${renderMarkdownAndMath(o.label, { inline: true })}`)
				.join("<br>")}</div></div>`;
		}
	}

	const thinkingHtml = ans.thinking
		? `<div class="lh-quote"><span class="lh-label">${escapeHtml(t.thoughtsQuoteLabel)}</span>${renderMarkdownAndMath(ans.thinking)}</div>`
		: "";

	let explanationHtml = "";
	if (s.explanation) {
		const collapseWhy = s.kind === "quiz" && s.questionType === "predict" && s.correct === true;
		if (collapseWhy) {
			explanationHtml = `<details><summary class="lh-details-toggle">${escapeHtml(t.whyToggle)}</summary><div style="margin-top:6px">${renderMarkdownAndMath(s.explanation)}</div></details>`;
		} else {
			explanationHtml = `<div><span class="lh-label">${escapeHtml(t.explanationLabel)}</span>${renderMarkdownAndMath(s.explanation)}</div>`;
		}
	}

	const committedHtml = s.committedAnswer
		? `<div><span class="lh-label">${escapeHtml(t.referenceAnswerLabel)}</span>${renderMarkdownAndMath(s.committedAnswer)}</div>`
		: "";

	root.innerHTML = `
    <div class="lh-card">
      <div class="lh-between">
        <div class="lh-row">
          <span class="lh-badge accent">${escapeHtml(roleLabel(s, lang))}</span>
          ${s.nodeId ? `<span class="lh-badge">${escapeHtml(s.nodeId)}</span>` : ""}
          ${statusBadge}
          ${confBadge}
        </div>
      </div>
      ${renderMarkdownAndMath(s.question)}
      <div class="lh-answered-box">
        ${learnerAnswerHtml}
        ${correctOptionHtml}
        ${thinkingHtml}
        ${explanationHtml}
        ${committedHtml}
      </div>
    </div>`;

	notifySizeChanged(app);
}

function render(): void {
	if (toolErrorMsg) {
		root.innerHTML = `<div class="lh-card"><div class="lh-badge err">${escapeHtml(toolErrorMsg)}</div></div>`;
		notifySizeChanged(app);
		return;
	}
	if (!state) {
		const lang = detectUiLang(streamingPreview ?? undefined);
		const t = stringsFor(lang);
		root.innerHTML = streamingPreview
			? `<div class="lh-card"><div class="lh-muted">${escapeHtml(t.waitingQuestion)}</div>${renderMarkdownAndMath(streamingPreview)}</div>`
			: `<div class="lh-card"><div class="lh-muted">${escapeHtml(t.waitingQuestion)}</div></div>`;
		notifySizeChanged(app);
		return;
	}

	const s = state;
	if (s.status === "answered") {
		renderAnsweredCard(s);
		return;
	}

	const lang = detectUiLang(s.question);
	const t = stringsFor(lang);
	const modeHint = s.mode === "multi-select" ? t.modeMulti : s.mode === "single-select" ? t.modeSingle : t.modeText;

	const optsHtml =
		s.mode === "text"
			? `<div>
          <label class="lh-label" for="lh-text-answer">${escapeHtml(t.yourAnswerLabel)}</label>
          <textarea id="lh-text-answer" class="lh-textarea" placeholder="${escapeHtml(t.yourAnswerPlaceholder)}">${escapeHtml(textAnswer)}</textarea>
        </div>`
			: `<div class="lh-options">
          ${(s.options ?? [])
						.map((opt) => {
							const isSel = selectedValues.has(opt.value);
							const inputType = s.mode === "multi-select" ? "checkbox" : "radio";
							const keyLabel = opt.letter ?? String(opt.index);
							return `<label class="lh-opt ${isSel ? "selected" : ""}">
                <input type="${inputType}" name="lh-opt" data-val="${escapeHtml(opt.value)}" ${isSel ? "checked" : ""} style="margin-top:3px">
                <span class="lh-opt-key">${escapeHtml(keyLabel)}</span>
                <div class="lh-opt-body">
                  <div>${renderMarkdownAndMath(opt.label, { inline: true })}</div>
                  ${opt.description ? `<div class="lh-opt-desc">${renderMarkdownAndMath(opt.description, { inline: true })}</div>` : ""}
                </div>
              </label>`;
						})
						.join("")}
          ${
						s.kind === "quiz"
							? `<label class="lh-opt ${dontKnow ? "selected" : ""}">
                  <input type="${s.mode === "multi-select" ? "checkbox" : "radio"}" name="lh-opt" id="lh-idk" ${dontKnow ? "checked" : ""} style="margin-top:3px">
                  <span class="lh-opt-key">?</span>
                  <div class="lh-opt-body">${escapeHtml(t.dontKnow)}</div>
                </label>`
							: s.kind === "ask"
								? `<label class="lh-opt ${otherSelected ? "selected" : ""}">
                    <input type="${s.mode === "multi-select" ? "checkbox" : "radio"}" name="lh-opt" id="lh-other-chk" ${otherSelected ? "checked" : ""} style="margin-top:3px">
                    <div class="lh-opt-body">
                      <div>${escapeHtml(t.otherOption)}</div>
                      ${
												otherSelected
													? `<input id="lh-other-input" class="lh-input" style="margin-top:6px" value="${escapeHtml(otherText)}" placeholder="${escapeHtml(t.otherPlaceholder)}">`
													: ""
											}
                    </div>
                  </label>`
								: ""
					}
        </div>`;

	const confidenceHtml =
		s.kind === "quiz" && !dontKnow
			? `<div class="lh-rail-wrap">
          <div class="lh-between">
            <span class="lh-label" style="margin-bottom:0">${escapeHtml(t.confidenceLabel)}</span>
            <span class="lh-muted">${confidence}% · ${escapeHtml(t.confidenceHint(confidence))}</span>
          </div>
          <div class="lh-rail" role="radiogroup" aria-label="${escapeHtml(t.confidenceLabel)}">
            ${CONFIDENCE_STOPS.map(
							(stop) =>
								`<button type="button" class="lh-rail-stop ${confidence === stop ? "active" : ""}" data-conf="${stop}">${stop}%</button>`,
						).join("")}
          </div>
        </div>`
			: "";

	root.innerHTML = `
    <div class="lh-card">
      <div class="lh-between">
        <div class="lh-row">
          <span class="lh-badge accent">${escapeHtml(roleLabel(s, lang))}</span>
          ${s.nodeId ? `<span class="lh-badge">${escapeHtml(s.nodeId)}</span>` : ""}
        </div>
        <span class="lh-muted">${escapeHtml(modeHint)}</span>
      </div>
      ${renderMarkdownAndMath(s.question)}
      ${s.details ? `<div class="lh-muted">${renderMarkdownAndMath(s.details)}</div>` : ""}
      ${optsHtml}
      ${confidenceHtml}
      <div>
        <label class="lh-label" for="lh-thinking">${escapeHtml(t.thinkOutLoudLabel)}</label>
        <textarea id="lh-thinking" class="lh-textarea" placeholder="${escapeHtml(t.thinkOutLoudPlaceholder)}">${escapeHtml(thinking)}</textarea>
      </div>
      ${errorMsg ? `<div class="lh-badge err">${escapeHtml(errorMsg)}</div>` : ""}
      <div class="lh-between">
        <button id="lh-skip" class="lh-btn ${skipArmed ? "danger" : ""}" ${submitting ? "disabled" : ""}>${escapeHtml(skipArmed ? t.skipConfirm : t.skip)}</button>
        <button id="lh-submit" class="lh-btn primary" ${submitting ? "disabled" : ""}>${escapeHtml(submitting ? t.submitting : t.submit)}</button>
      </div>
      <div class="lh-hotkeys">${escapeHtml(s.mode === "text" ? t.hotkeyHintText : t.hotkeyHintQuiz)}</div>
    </div>`;

	if (s.mode === "text") {
		const ta = document.getElementById("lh-text-answer") as HTMLTextAreaElement;
		ta.oninput = () => {
			textAnswer = ta.value;
			skipArmed = false;
		};
	} else {
		root.querySelectorAll<HTMLInputElement>("input[data-val]").forEach((inp) => {
			inp.onchange = () => {
				const v = inp.dataset.val!;
				toggleOptionByValue(v);
			};
		});
		const idk = document.getElementById("lh-idk") as HTMLInputElement | null;
		if (idk) {
			idk.onchange = () => {
				dontKnow = idk.checked;
				if (dontKnow) selectedValues.clear();
				skipArmed = false;
				render();
			};
		}
		const otherChk = document.getElementById("lh-other-chk") as HTMLInputElement | null;
		if (otherChk) {
			otherChk.onchange = () => {
				otherSelected = otherChk.checked;
				if (otherSelected && s.mode === "single-select") {
					selectedValues.clear();
				}
				skipArmed = false;
				render();
				if (otherSelected) {
					(document.getElementById("lh-other-input") as HTMLInputElement | null)?.focus();
				}
			};
		}
		const otherInp = document.getElementById("lh-other-input") as HTMLInputElement | null;
		if (otherInp) {
			otherInp.oninput = () => {
				otherText = otherInp.value;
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
	document.getElementById("lh-skip")!.onclick = () => {
		if (!skipArmed) {
			skipArmed = true;
			render();
		} else {
			skipArmed = false;
			void submit(true);
		}
	};

	notifySizeChanged(app);
}

async function submit(dismissed: boolean): Promise<void> {
	if (!state || submitting) return;
	const lang = detectUiLang(state.question);
	const t = stringsFor(lang);

	if (!dismissed) {
		if (state.mode === "text" && !textAnswer.trim()) {
			errorMsg = t.errNeedText;
			render();
			return;
		}
		if (state.mode !== "text") {
			if (state.kind === "ask") {
				if (otherSelected && !otherText.trim()) {
					errorMsg = t.errNeedOther;
					render();
					return;
				}
				if (!otherSelected && selectedValues.size === 0) {
					errorMsg = t.errNeedOption;
					render();
					return;
				}
			} else if (!dontKnow && selectedValues.size === 0) {
				errorMsg = t.errNeedOption;
				render();
				return;
			}
		}
	}

	submitting = true;
	errorMsg = "";
	skipArmed = false;
	render();
	try {
		const args: Record<string, unknown> = {
			sessionId: state.sessionId,
			questionId: state.questionId,
			...(dismissed ? { dismissed: true } : {}),
			...(!dismissed && state.mode === "text" ? { text: textAnswer.trim() } : {}),
			...(!dismissed && state.mode !== "text" ? { values: [...selectedValues], dontKnow } : {}),
			...(!dismissed && state.kind === "ask" && otherSelected && otherText.trim()
				? { other: otherText.trim() }
				: {}),
			...(!dismissed && state.kind === "quiz" && !dontKnow ? { confidence } : {}),
			...(thinking.trim() ? { thinking: thinking.trim() } : {}),
		};
		const res = await app.callServerTool({ name: "submit_answer", arguments: args });
		const sc = (res as { structuredContent?: unknown })?.structuredContent as Partial<QuestionPayload> | undefined;
		if (sc && state) {
			state = { ...state, ...sc, status: "answered" };
		}

		const selectedOpts = (state.options ?? []).filter((o) => selectedValues.has(o.value));
		const humanMsg = formatLearnerAnswerMessage({
			lang,
			kind: state.kind,
			dismissed,
			dontKnow,
			selectedOptions: selectedOpts,
			other: otherSelected ? otherText.trim() : undefined,
			text: state.mode === "text" ? textAnswer.trim() : undefined,
			confidence: state.kind === "quiz" && !dontKnow ? confidence : undefined,
			correct: state.correct,
			thinking: thinking.trim() || undefined,
		});

		await app.sendMessage({
			role: "user",
			content: [{ type: "text", text: humanMsg }],
		});
	} catch (err) {
		errorMsg = err instanceof Error ? err.message : String(err);
	} finally {
		submitting = false;
		render();
	}
}

render();
