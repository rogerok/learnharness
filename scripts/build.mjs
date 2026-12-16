import * as esbuild from "esbuild";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIST = path.join(ROOT, "dist");
const UI_SRC = path.join(ROOT, "src", "mcp", "ui");
const UI_DEST = path.join(DIST, "ui");

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(UI_DEST, { recursive: true });

function buildInlineKatexCss() {
	const katexDist = path.join(ROOT, "node_modules", "katex", "dist");
	const rawCss = fs.readFileSync(path.join(katexDist, "katex.min.css"), "utf-8");
	const fontsDir = path.join(katexDist, "fonts");
	const fontCache = new Map();
	const fontFaceSrcRe =
		/src:url\(fonts\/([^)]+\.woff2)\)\s*format\("woff2"\)(?:,url\(fonts\/[^)]+\.woff\)\s*format\("woff"\))?(?:,url\(fonts\/[^)]+\.ttf\)\s*format\("truetype"\))?/g;
	return rawCss.replace(fontFaceSrcRe, (_match, fileName) => {
		let b64 = fontCache.get(fileName);
		if (!b64) {
			const buf = fs.readFileSync(path.join(fontsDir, fileName));
			b64 = buf.toString("base64");
			fontCache.set(fileName, b64);
		}
		return `src:url("data:font/woff2;base64,${b64}") format("woff2")`;
	});
}

await esbuild.build({
	entryPoints: [path.join(ROOT, "src", "mcp", "index.ts")],
	bundle: true,
	platform: "node",
	target: "node22",
	format: "esm",
	outfile: path.join(DIST, "mcp-server.mjs"),
	banner: {
		js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
	},
	external: ["pdfjs-dist", "pdfjs-dist/*"],
	sourcemap: false,
	logLevel: "info",
});

const katexCss = buildInlineKatexCss().replace(/<\/style>/gi, "<\\/style>");

const uiViews = [
	{ entry: "question-card.ts", out: "question-card.html", title: "LearnHarness Question" },
	{ entry: "problem-card.ts", out: "problem-card.html", title: "LearnHarness Practice Problem" },
	{ entry: "plan-panel.ts", out: "plan-panel.html", title: "LearnHarness Lesson Plan" },
	{ entry: "graph-explorer.ts", out: "graph-explorer.html", title: "LearnHarness Knowledge Graph" },
	{ entry: "sandbox-card.ts", out: "sandbox-card.html", title: "LearnHarness Interactive Sandbox" },
];

for (const view of uiViews) {
	const result = await esbuild.build({
		entryPoints: [path.join(UI_SRC, view.entry)],
		bundle: true,
		platform: "browser",
		target: "es2022",
		format: "iife",
		minify: true,
		write: false,
	});
	const js = result.outputFiles[0]?.text ?? "";
	const safeJs = js.replace(/<\/script>/gi, "<\\/script>");
	const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${view.title}</title>
  <style id="katex-css">${katexCss}</style>
</head>
<body>
  <div id="root"></div>
  <script>${safeJs}</script>
</body>
</html>
`;
	fs.writeFileSync(path.join(UI_DEST, view.out), html, "utf-8");
}

// Bundle minimal pdfjs-dist runtime assets (no source maps) so installed plugin works without node_modules
const pdfSrc = path.join(ROOT, "node_modules", "pdfjs-dist");
const pdfDest = path.join(DIST, "pdfjs-dist");
const pdfLegacyDest = path.join(pdfDest, "legacy", "build");
fs.mkdirSync(pdfLegacyDest, { recursive: true });
for (const file of ["pdf.mjs", "pdf.worker.mjs"]) {
	fs.copyFileSync(path.join(pdfSrc, "legacy", "build", file), path.join(pdfLegacyDest, file));
}
fs.cpSync(path.join(pdfSrc, "standard_fonts"), path.join(pdfDest, "standard_fonts"), { recursive: true });
fs.cpSync(path.join(pdfSrc, "wasm"), path.join(pdfDest, "wasm"), { recursive: true });

console.log(`Built dist/mcp-server.mjs, ${uiViews.length} MCP App HTML views, and standalone pdfjs-dist runtime in dist/`);
