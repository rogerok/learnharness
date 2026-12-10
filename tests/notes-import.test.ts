import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { chunkNotes, readAndPrepareNotesFile, sourceIdForPath } from "../src/import/notes.ts";
import { createServerContext } from "../src/mcp/context.ts";
import { createLearnHarnessMcpServer } from "../src/mcp/server.ts";

/** Build a tiny valid single-page PDF in memory with readable text. */
function makeMinimalPdf(text: string): Buffer {
	const safe = text.replace(/[()\\]/g, "\\$&");
	const streamContent = `BT /F1 12 Tf 72 720 Td (${safe}) Tj ET`;
	const objects = [
		"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
		"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
		"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
		`4 0 obj\n<< /Length ${Buffer.byteLength(streamContent)} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
		"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
	];
	let pdf = "%PDF-1.4\n";
	const offsets: number[] = [0];
	for (const obj of objects) {
		offsets.push(Buffer.byteLength(pdf));
		pdf += obj;
	}
	const xrefOffset = Buffer.byteLength(pdf);
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (let i = 1; i <= objects.length; i++) {
		pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
	}
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
	return Buffer.from(pdf, "utf-8");
}

test("notes import chunks markdown, rejects unsupported/binary files, and extracts minimal PDF", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-notes-test-"));
	try {
		const mdPath = path.join(dir, "calculus.md");
		fs.writeFileSync(mdPath, "# Limits\n\nA limit describes behavior near a point.\n".repeat(40), "utf-8");

		const prepared = await readAndPrepareNotesFile(mdPath, { chunkTokens: 120 });
		assert.equal(prepared.sourceId, sourceIdForPath(path.resolve(mdPath)));
		assert.ok(prepared.sourceId.startsWith("src_"));
		assert.ok(prepared.chunks.length >= 2);
		assert.deepEqual(chunkNotes("", 100), []);

		// Unsupported extension
		const exePath = path.join(dir, "binary.exe");
		fs.writeFileSync(exePath, "hello");
		await assert.rejects(() => readAndPrepareNotesFile(exePath), /not supported|isn't supported/i);

		// Binary NUL heuristic
		const binTxt = path.join(dir, "nul.txt");
		fs.writeFileSync(binTxt, Buffer.from([0x61, 0x00, 0x62]));
		await assert.rejects(() => readAndPrepareNotesFile(binTxt), /plain text/i);

		// Minimal PDF conversion
		const pdfPath = path.join(dir, "lecture.pdf");
		fs.writeFileSync(pdfPath, makeMinimalPdf("Unconditional truths come first"));
		const pdfPrepared = await readAndPrepareNotesFile(pdfPath);
		assert.ok(pdfPrepared.text.includes("Unconditional truths come first"));
		assert.ok(pdfPrepared.notice?.includes("Scanned pages"));
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("MCP notes_prepare_import returns compact manifest, notes_get_chunk refreshes digest, and notes_read_pdf_pages reads PDF", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-notes-mcp-"));
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-notes-data-"));
	const ctx = createServerContext(dataDir);
	const { server } = createLearnHarnessMcpServer(ctx);
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "notes-mcp-test", version: "1.0.0" });
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

	try {
		const mdPath = path.join(dir, "long-notes.md");
		const bigContent = "# Chapter 1\n\nEvery convergent sequence is bounded.\n".repeat(120);
		fs.writeFileSync(mdPath, bigContent, "utf-8");

		const prep = await client.callTool({
			name: "notes_prepare_import",
			arguments: { filePath: mdPath, chunkTokens: 512 },
		});
		assert.notEqual(prep.isError, true);
		const prepSc = prep.structuredContent as {
			sourceId: string;
			totalChunks: number;
			chunkTokenCounts: number[];
			firstChunk: { index: number; total: number; text: string };
			chunks?: unknown;
		};
		assert.ok(prepSc.totalChunks >= 2);
		assert.equal(prepSc.chunks, undefined, "must not dump all chunks inline");
		assert.equal(prepSc.firstChunk.index, 1);
		assert.equal(prepSc.chunkTokenCounts.length, prepSc.totalChunks);

		// Merge chunk 1 finding into graph, then fetch chunk 2 and verify existingDigest reflects chunk 1
		await client.callTool({
			name: "graph_merge_findings",
			arguments: {
				sourceId: prepSc.sourceId,
				findings: {
					propositions: [
						{ id: "p1", name: "Boundedness", statement: "Every convergent sequence is bounded.", aliases: [] },
					],
					chains: [],
				},
				verdicts: { links: [] },
			},
		});

		const chunk2 = await client.callTool({
			name: "notes_get_chunk",
			arguments: { sourceId: prepSc.sourceId, chunkIndex: 2 },
		});
		assert.notEqual(chunk2.isError, true);
		const c2Sc = chunk2.structuredContent as { index: number; text: string; existingDigest: string };
		assert.equal(c2Sc.index, 2);
		assert.ok(c2Sc.text.length > 0);
		assert.ok(c2Sc.existingDigest.includes("Boundedness"));

		// Targeted PDF page read
		const pdfPath = path.join(dir, "slides.pdf");
		fs.writeFileSync(pdfPath, makeMinimalPdf("Targeted PDF page text"));
		const pdfRead = await client.callTool({
			name: "notes_read_pdf_pages",
			arguments: { filePath: pdfPath, startPage: 1, endPage: 1 },
		});
		assert.notEqual(pdfRead.isError, true);
		const pdfSc = pdfRead.structuredContent as { totalPages: number; markdown: string };
		assert.equal(pdfSc.totalPages, 1);
		assert.ok(pdfSc.markdown.includes("Targeted PDF page text"));
	} finally {
		await client.close();
		await server.close();
		fs.rmSync(dir, { recursive: true, force: true });
		fs.rmSync(dataDir, { recursive: true, force: true });
	}
});
