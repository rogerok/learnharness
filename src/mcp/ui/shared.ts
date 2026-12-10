import {
	App,
	applyDocumentTheme,
	applyHostFonts,
	applyHostStyleVariables,
	type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import hljs from "highlight.js/lib/common";

export const BASE_CSS = `
:root {
  color-scheme: light dark;
  --lh-bg: var(--color-background-primary, #ffffff);
  --lh-bg-2: var(--color-background-secondary, #f6f7f9);
  --lh-bg-3: var(--color-background-tertiary, #eef0f4);
  --lh-fg: var(--color-text-primary, #14171a);
  --lh-fg-muted: var(--color-text-secondary, #5b6572);
  --lh-border: var(--color-border-primary, rgba(127, 136, 150, 0.28));
  --lh-accent: var(--color-accent-primary, #2563eb);
  --lh-accent-fg: #ffffff;
  --lh-ok: #16a34a;
  --lh-ok-bg: rgba(22, 163, 74, 0.12);
  --lh-err: #dc2626;
  --lh-err-bg: rgba(220, 38, 38, 0.12);
  --lh-warn: #d97706;
  --lh-warn-bg: rgba(217, 119, 6, 0.12);
  --lh-radius: 10px;
  --lh-font: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
  --lh-mono: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  --hljs-kw: #cf222e;
  --hljs-str: #0a3069;
  --hljs-com: #6e7781;
  --hljs-num: #0550ae;
  --hljs-fn: #8250df;
  --hljs-type: #953800;
  --hljs-var: #24292f;
  --hljs-attr: #116329;
  --hljs-meta: #0550ae;
}
:root[data-theme="dark"] {
  --lh-bg: var(--color-background-primary, #16181d);
  --lh-bg-2: var(--color-background-secondary, #1e2128);
  --lh-bg-3: var(--color-background-tertiary, #272b34);
  --lh-fg: var(--color-text-primary, #f1f5f9);
  --lh-fg-muted: var(--color-text-secondary, #94a3b8);
  --lh-border: var(--color-border-primary, rgba(148, 163, 184, 0.24));
  --lh-accent: var(--color-accent-primary, #3b82f6);
  --hljs-kw: #ff7b72;
  --hljs-str: #a5d6ff;
  --hljs-com: #8b949e;
  --hljs-num: #79c0ff;
  --hljs-fn: #d2a8ff;
  --hljs-type: #ffa657;
  --hljs-var: #e6edf3;
  --hljs-attr: #7ee787;
  --hljs-meta: #79c0ff;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --lh-bg: var(--color-background-primary, #16181d);
    --lh-bg-2: var(--color-background-secondary, #1e2128);
    --lh-bg-3: var(--color-background-tertiary, #272b34);
    --lh-fg: var(--color-text-primary, #f1f5f9);
    --lh-fg-muted: var(--color-text-secondary, #94a3b8);
    --lh-border: var(--color-border-primary, rgba(148, 163, 184, 0.24));
    --lh-accent: var(--color-accent-primary, #3b82f6);
    --hljs-kw: #ff7b72;
    --hljs-str: #a5d6ff;
    --hljs-com: #8b949e;
    --hljs-num: #79c0ff;
    --hljs-fn: #d2a8ff;
    --hljs-type: #ffa657;
    --hljs-var: #e6edf3;
    --hljs-attr: #7ee787;
    --hljs-meta: #79c0ff;
  }
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: transparent;
  color: var(--lh-fg);
  font-family: var(--lh-font);
  font-size: 14px;
  line-height: 1.5;
}
.lh-card {
  background: var(--lh-bg);
  border: 1px solid var(--lh-border);
  border-radius: var(--lh-radius);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.lh-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.lh-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.lh-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--lh-bg-3);
  color: var(--lh-fg-muted);
}
.lh-badge.accent { background: rgba(37, 99, 235, 0.14); color: var(--lh-accent); }
.lh-badge.ok { background: var(--lh-ok-bg); color: var(--lh-ok); }
.lh-badge.err { background: var(--lh-err-bg); color: var(--lh-err); }
.lh-badge.warn { background: var(--lh-warn-bg); color: var(--lh-warn); }
.lh-title { font-size: 15px; font-weight: 600; margin: 0; }
.lh-muted { color: var(--lh-fg-muted); font-size: 12.5px; }
.lh-prose p { margin: 0 0 8px 0; }
.lh-prose p:last-child { margin-bottom: 0; }
.lh-code-wrap {
  margin: 8px 0;
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  background: var(--lh-bg-2);
  overflow: hidden;
}
.lh-code-wrap:first-child { margin-top: 0; }
.lh-code-wrap:last-child { margin-bottom: 0; }
.lh-code-lang {
  font-family: var(--lh-mono);
  font-size: 11px;
  color: var(--lh-fg-muted);
  padding: 4px 10px;
  border-bottom: 1px solid var(--lh-border);
  background: var(--lh-bg-3);
  text-transform: lowercase;
}
.lh-prose pre {
  margin: 0;
  background: transparent;
  border: none;
  padding: 10px 12px;
  overflow-x: auto;
  font-family: var(--lh-mono);
  font-size: 12.5px;
  line-height: 1.5;
}
.lh-prose pre code {
  background: transparent;
  padding: 0;
  border-radius: 0;
  font-size: inherit;
}
.lh-prose code {
  font-family: var(--lh-mono);
  background: var(--lh-bg-2);
  padding: 1px 4px;
  border-radius: 4px;
  font-size: 0.92em;
}
.hljs-keyword, .hljs-selector-tag, .hljs-operator { color: var(--hljs-kw); }
.hljs-string, .hljs-regexp, .hljs-addition { color: var(--hljs-str); }
.hljs-comment, .hljs-quote { color: var(--hljs-com); font-style: italic; }
.hljs-number, .hljs-literal, .hljs-symbol, .hljs-bullet { color: var(--hljs-num); }
.hljs-title, .hljs-section, .hljs-title.function_ { color: var(--hljs-fn); }
.hljs-type, .hljs-built_in, .hljs-title.class_ { color: var(--hljs-type); }
.hljs-variable, .hljs-template-variable, .hljs-property { color: var(--hljs-var); }
.hljs-attr, .hljs-attribute, .hljs-selector-attr { color: var(--hljs-attr); }
.hljs-meta, .hljs-doctag { color: var(--hljs-meta); }
.hljs-deletion { color: var(--lh-err); }
.hljs-emphasis { font-style: italic; }
.hljs-strong { font-weight: 700; }
.lh-btn {
  appearance: none;
  border: 1px solid var(--lh-border);
  background: var(--lh-bg-2);
  color: var(--lh-fg);
  border-radius: 8px;
  padding: 7px 12px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: opacity 0.12s ease, background 0.12s ease;
}
.lh-btn:hover:not(:disabled) { background: var(--lh-bg-3); }
.lh-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.lh-btn.primary {
  background: var(--lh-accent);
  border-color: var(--lh-accent);
  color: var(--lh-accent-fg);
}
.lh-btn.primary:hover:not(:disabled) { opacity: 0.92; }
.lh-btn.danger {
  border-color: rgba(220, 38, 38, 0.4);
  color: var(--lh-err);
}
.lh-textarea, .lh-input, .lh-select {
  width: 100%;
  background: var(--lh-bg-2);
  color: var(--lh-fg);
  border: 1px solid var(--lh-border);
  border-radius: 8px;
  padding: 8px 10px;
  font-family: var(--lh-font);
  font-size: 13px;
}
.lh-textarea { min-height: 68px; resize: vertical; }
.lh-label { display: block; font-size: 12px; font-weight: 600; color: var(--lh-fg-muted); margin-bottom: 4px; }
`;

export function escapeHtml(input: string): string {
	return input
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function highlightCode(code: string, langRaw: string): { html: string; language: string } {
	const lang = langRaw.trim().toLowerCase();
	const trimmed = code.replace(/\n$/, "");
	try {
		if (lang && hljs.getLanguage(lang)) {
			const res = hljs.highlight(trimmed, { language: lang, ignoreIllegals: true });
			return { html: res.value, language: lang };
		}
		if (!lang) {
			const res = hljs.highlightAuto(trimmed);
			return { html: res.value, language: res.language ?? "" };
		}
	} catch {
		// fall back to escaped plain code
	}
	return { html: escapeHtml(trimmed), language: lang };
}

/** Safe markdown formatter for cards with highlight.js syntax highlighting on code blocks. */
export function renderSimpleMarkdown(raw: string): string {
	const text = raw.replace(/\r\n/g, "\n");
	const chunks: string[] = [];
	const fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;
	let last = 0;
	let match: RegExpExecArray | null;
	while ((match = fenceRe.exec(text)) !== null) {
		if (match.index > last) {
			chunks.push(formatInlineParagraphs(text.slice(last, match.index)));
		}
		const { html, language } = highlightCode(match[2] ?? "", match[1] ?? "");
		const header = language ? `<div class="lh-code-lang">${escapeHtml(language)}</div>` : "";
		chunks.push(`<div class="lh-code-wrap">${header}<pre><code class="hljs">${html}</code></pre></div>`);
		last = match.index + match[0].length;
	}
	if (last < text.length) {
		chunks.push(formatInlineParagraphs(text.slice(last)));
	}
	return `<div class="lh-prose">${chunks.join("")}</div>`;
}

function formatInlineParagraphs(segment: string): string {
	return segment
		.split(/\n{2,}/)
		.map((p) => p.trim())
		.filter(Boolean)
		.map((p) => {
			let s = escapeHtml(p);
			s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
			s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
			s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
			s = s.replace(/\n/g, "<br>");
			return `<p>${s}</p>`;
		})
		.join("");
}

export function applyContextTheme(ctx?: McpUiHostContext): void {
	if (!ctx) return;
	if (ctx.theme) applyDocumentTheme(ctx.theme);
	if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
	if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
}

export function createConnectedApp(
	name: string,
	onReady?: (app: App) => void,
): App {
	const app = new App({ name, version: "1.0.0" }, {}, { autoResize: true });
	app.onhostcontextchanged = (ctx) => applyContextTheme(ctx);
	void app.connect().then(() => {
		applyContextTheme(app.getHostContext());
		onReady?.(app);
	}).catch(() => {
		onReady?.(app);
	});
	return app;
}
