import hljs from "highlight.js/lib/common";
import katex from "katex";
import { Marked } from "marked";
import { escapeHtml } from "./shared.ts";

const CODE_TOKEN_RE = /@@LHCODE(\d+)@@/g;
const MATH_TOKEN_RE = /@@LHMATH(\d+)@@/g;

function highlightCode(code: string, lang: string): string {
	const trimmedLang = lang.trim().toLowerCase();
	if (trimmedLang && hljs.getLanguage(trimmedLang)) {
		try {
			return hljs.highlight(code, { language: trimmedLang, ignoreIllegals: true }).value;
		} catch {
			return escapeHtml(code);
		}
	}
	return escapeHtml(code);
}

function renderLatex(expr: string, displayMode: boolean): string {
	try {
		return katex.renderToString(expr.trim(), {
			displayMode,
			throwOnError: false,
			strict: false,
			output: "htmlAndMathml",
		});
	} catch {
		return `<code>${escapeHtml(expr)}</code>`;
	}
}

const markedInstance = new Marked({
	gfm: true,
	breaks: true,
});

markedInstance.use({
	renderer: {
		html(token) {
			return escapeHtml(token.raw);
		},
		link(token) {
			const label = this.parser.parseInline(token.tokens);
			return `<span class="lh-link" title="${escapeHtml(token.href)}">${label}</span>`;
		},
	},
});

/**
 * Render GFM Markdown + KaTeX math + syntax-highlighted code blocks safely.
 *
 * Pipeline:
 * 1. Extract fenced code blocks and inline code into placeholders so math
 *    extraction never touches `$` inside code.
 * 2. Extract block math (`$$...$$`, `\[...\]`) and inline math (`$...$`,
 *    `\(...\)`), render via KaTeX, and stash into placeholders so Markdown
 *    never mangles `_`, `*`, `\`, `{`, `}` inside formulas.
 * 3. Parse remaining text with `marked` (GFM + line breaks, raw HTML escaped).
 * 4. Restore math and code placeholders.
 */
export function renderMarkdownAndMath(raw: string, opts?: { inline?: boolean }): string {
	if (!raw) return "";
	let text = raw.replace(/\r\n/g, "\n");

	const codeSlots: string[] = [];
	const mathSlots: string[] = [];

	// 1a. Fenced code blocks
	text = text.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, (_m, lang: string, body: string) => {
		const idx = codeSlots.length;
		const cls = lang ? ` class="hljs language-${escapeHtml(lang)}"` : ` class="hljs"`;
		codeSlots.push(`<pre><code${cls}>${highlightCode(body, lang)}</code></pre>`);
		return `\n@@LHCODE${idx}@@\n`;
	});

	// 1b. Inline code spans
	text = text.replace(/`([^`\n]+)`/g, (_m, code: string) => {
		const idx = codeSlots.length;
		codeSlots.push(`<code>${escapeHtml(code)}</code>`);
		return `@@LHCODE${idx}@@`;
	});

	// 2a. Block LaTeX: $$...$$ and \[...\]
	text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
		const idx = mathSlots.length;
		mathSlots.push(`<div class="lh-math-block">${renderLatex(expr, true)}</div>`);
		return `@@LHMATH${idx}@@`;
	});
	text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_m, expr: string) => {
		const idx = mathSlots.length;
		mathSlots.push(`<div class="lh-math-block">${renderLatex(expr, true)}</div>`);
		return `@@LHMATH${idx}@@`;
	});

	// 2b. Inline LaTeX: $...$ (non-whitespace edges, supports escaped \$) and \(...\)
	text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_m, expr: string) => {
		const idx = mathSlots.length;
		mathSlots.push(renderLatex(expr, false));
		return `@@LHMATH${idx}@@`;
	});
	text = text.replace(/(?<!\\)\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$/g, (_m, expr: string) => {
		const idx = mathSlots.length;
		mathSlots.push(renderLatex(expr, false));
		return `@@LHMATH${idx}@@`;
	});

	// 3. Render GFM Markdown
	let html = opts?.inline
		? (markedInstance.parseInline(text) as string)
		: (markedInstance.parse(text) as string);

	// 4. Restore math and code placeholders
	html = html.replace(MATH_TOKEN_RE, (_m, idxStr: string) => mathSlots[Number(idxStr)] ?? "");
	html = html.replace(CODE_TOKEN_RE, (_m, idxStr: string) => codeSlots[Number(idxStr)] ?? "");

	return opts?.inline ? `<span class="lh-prose-inline">${html}</span>` : `<div class="lh-prose">${html}</div>`;
}
