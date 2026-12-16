import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");

function parseFrontmatter(content: string): Record<string, string> {
	const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	assert.ok(match, "Missing YAML frontmatter");
	const out: Record<string, string> = {};
	for (const line of match[1]!.split(/\r?\n/)) {
		const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
		if (kv) out[kv[1]!] = kv[2]!.trim().replace(/^["']|["']$/g, "");
	}
	return out;
}

test("Antigravity plugin manifest, MCP config, agents, skills, and rules match schema rules", () => {
	const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "plugin.json"), "utf-8"));
	assert.match(manifest.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
	assert.equal(manifest.$schema, "https://antigravity.google/schemas/v1/plugin.json");
	assert.ok(manifest.displayName && !/^(Antigravity|Gemini|Claude|Cursor)/i.test(manifest.displayName));
	assert.ok(Array.isArray(manifest.suggestedPrompts) && manifest.suggestedPrompts.length <= 3);
	assert.equal(fs.existsSync(path.join(ROOT, manifest.logo)), true);

	const mcpConfig = JSON.parse(fs.readFileSync(path.join(ROOT, "mcp_config.json"), "utf-8"));
	const server = mcpConfig.mcpServers?.learnharness;
	assert.ok(server);
	assert.equal(server.command, "node");
	assert.deepEqual(server.args, ["${PLUGIN_ROOT}/dist/mcp-server.mjs"]);
	assert.equal(server.env.LH_DATA_DIR, "${PLUGIN_DATA}");

	for (const agentFile of ["tutor.md", "practitioner.md", "graph-extractor.md", "graph-auditor.md"]) {
		const raw = fs.readFileSync(path.join(ROOT, "agents", agentFile), "utf-8");
		const fm = parseFrontmatter(raw);
		assert.equal(fm.name, agentFile.replace(/\.md$/, ""));
		assert.ok(fm.description && fm.description.length > 0);
	}

	for (const skillDir of ["teach", "practice", "import-notes", "knowledge-graph", "unblock", "apply"]) {
		const raw = fs.readFileSync(path.join(ROOT, "skills", skillDir, "SKILL.md"), "utf-8");
		const fm = parseFrontmatter(raw);
		assert.equal(fm.name, skillDir);
		assert.ok(fm.description && fm.description.length > 0);
	}

	const ruleRaw = fs.readFileSync(path.join(ROOT, "rules", "teaching-language.md"), "utf-8");
	const ruleFm = parseFrontmatter(ruleRaw);
	assert.equal(ruleFm.trigger, "always_on");
	assert.ok(ruleFm.description && ruleFm.description.length > 0);
});

test("ToS Section 6 static guard: no external LLM clients, token extraction, or agy subprocess spawning", () => {
	const forbidden = [
		/@earendil-works\/pi-/,
		/cloudcode-pa\.googleapis\.com/,
		/claude-code/,
		/auth\.json/,
		/chatgpt-credentials/,
		/spawn\s*\(\s*["']agy/,
		/execFile\s*\(\s*["']agy/,
	];

	function walk(dir: string): string[] {
		const files: string[] = [];
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) files.push(...walk(full));
			else if (entry.name.endsWith(".ts") || entry.name.endsWith(".mjs")) files.push(full);
		}
		return files;
	}

	for (const file of walk(path.join(ROOT, "src"))) {
		const text = fs.readFileSync(file, "utf-8");
		for (const re of forbidden) {
			assert.equal(re.test(text), false, `Forbidden ToS/legacy pattern ${re} found in ${file}`);
		}
	}
});
