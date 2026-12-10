import {
	App,
	applyDocumentTheme,
	applyHostFonts,
	applyHostStyleVariables,
	type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";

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
.lh-prose ul, .lh-prose ol { margin: 4px 0 8px 0; padding-left: 20px; }
.lh-prose blockquote {
  margin: 6px 0;
  padding: 4px 10px;
  border-left: 3px solid var(--lh-border);
  color: var(--lh-fg-muted);
}
.lh-prose table {
  border-collapse: collapse;
  width: 100%;
  margin: 6px 0;
  font-size: 13px;
}
.lh-prose th, .lh-prose td {
  border: 1px solid var(--lh-border);
  padding: 5px 8px;
  text-align: left;
}
.lh-prose th { background: var(--lh-bg-2); font-weight: 600; }
.lh-prose pre {
  background: var(--lh-bg-2);
  border: 1px solid var(--lh-border);
  border-radius: 6px;
  padding: 8px 10px;
  overflow-x: auto;
  font-family: var(--lh-mono);
  font-size: 12.5px;
  margin: 6px 0;
}
.lh-prose code, .lh-prose-inline code {
  font-family: var(--lh-mono);
  background: var(--lh-bg-2);
  padding: 1px 4px;
  border-radius: 4px;
  font-size: 0.92em;
}
.lh-prose pre code { background: transparent; padding: 0; }
.lh-math-block { overflow-x: auto; padding: 4px 0; }
.lh-link { color: var(--lh-accent); text-decoration: underline; }
.hljs-keyword, .hljs-selector-tag, .hljs-built_in { color: #7c3aed; }
.hljs-string, .hljs-attr, .hljs-addition { color: #16a34a; }
.hljs-number, .hljs-literal, .hljs-symbol { color: #d97706; }
.hljs-comment, .hljs-quote { color: var(--lh-fg-muted); font-style: italic; }
.hljs-title, .hljs-section, .hljs-function { color: var(--lh-accent); }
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
.lh-btn.sm { padding: 4px 8px; font-size: 12px; border-radius: 6px; }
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
.lh-hotkeys { font-size: 11px; color: var(--lh-fg-muted); opacity: 0.85; }
`;

export function escapeHtml(input: string): string {
	return input
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

export function applyContextTheme(ctx?: McpUiHostContext): void {
	if (!ctx) return;
	if (ctx.theme) applyDocumentTheme(ctx.theme);
	if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
	if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
}

export interface ConnectedAppHandlers {
	onToolInput?: (params: unknown) => void;
	onToolResult?: (result: unknown) => void;
	onReady?: (app: App) => void;
}

export function notifySizeChanged(app: App): void {
	try {
		const root = document.getElementById("root") ?? document.body;
		const rect = root.getBoundingClientRect();
		const height = Math.ceil(Math.max(rect.height, root.scrollHeight, 48));
		const width = Math.ceil(Math.max(rect.width, root.scrollWidth));
		void app.sendSizeChanged({ width, height });
	} catch {
		// Host may not be connected yet
	}
}

export function createConnectedApp(
	name: string,
	handlers?: ConnectedAppHandlers | ((app: App) => void),
): App {
	const resolved: ConnectedAppHandlers =
		typeof handlers === "function" ? { onReady: handlers } : (handlers ?? {});

	const app = new App({ name, version: "1.0.0" }, {}, { autoResize: true });

	// Register ALL handlers strictly BEFORE app.connect() so no initial host
	// notifications (tool-input / tool-result / host-context) are ever dropped.
	app.onhostcontextchanged = (ctx) => applyContextTheme(ctx);
	if (resolved.onToolInput) {
		app.ontoolinput = (params) => resolved.onToolInput?.(params);
	}
	if (resolved.onToolResult) {
		app.ontoolresult = (result) => resolved.onToolResult?.(result);
	}

	const setupResizeObserver = () => {
		const root = document.getElementById("root");
		if (root && typeof ResizeObserver !== "undefined") {
			const ro = new ResizeObserver(() => notifySizeChanged(app));
			ro.observe(root);
		}
		requestAnimationFrame(() => notifySizeChanged(app));
	};

	void app
		.connect()
		.then(() => {
			applyContextTheme(app.getHostContext());
			setupResizeObserver();
			resolved.onReady?.(app);
		})
		.catch(() => {
			// Standalone browser preview or unit test without host bridge
			resolved.onReady?.(app);
		});

	return app;
}
