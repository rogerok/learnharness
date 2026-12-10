import * as crypto from "node:crypto";
import * as fsSync from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "../config.ts";
import { documentToMarkdown, joinPages } from "./pdf-markdown.ts";

export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
export const MAX_PDF_PAGES = 1000;
export const DEFAULT_CHUNK_TOKENS = 4096;

const IMPORT_EXTENSION_NAMES = ["txt", "md", "markdown", "rst", "org", "adoc", "tex", "pdf"];
export const IMPORT_EXTENSIONS = new RegExp(`\\.(?:${IMPORT_EXTENSION_NAMES.join("|")})$`, "i");
export const UNSUPPORTED_TYPE_MESSAGE = "This file type isn't supported. Use text, Markdown, or PDF.";
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // "%PDF-"

function pdfjsRootDir(): string {
	const distCandidate = path.join(ROOT, "dist", "pdfjs-dist");
	if (fsSync.existsSync(distCandidate)) return distCandidate;
	return path.join(ROOT, "node_modules", "pdfjs-dist");
}

function standardFontsDir(): string {
	return path.join(pdfjsRootDir(), "standard_fonts") + "/";
}

function pdfWasmDir(): string {
	return path.join(pdfjsRootDir(), "wasm") + "/";
}

async function loadPdfjs() {
	const distEntry = path.join(ROOT, "dist", "pdfjs-dist", "legacy", "build", "pdf.mjs");
	if (fsSync.existsSync(distEntry)) {
		return import(pathToFileURL(distEntry).href) as Promise<typeof import("pdfjs-dist/legacy/build/pdf.mjs")>;
	}
	return import("pdfjs-dist/legacy/build/pdf.mjs");
}

export function sourceIdForPath(filePath: string): string {
	return `src_${crypto.createHash("sha256").update(filePath).digest("hex").slice(0, 12)}`;
}

export function chunkNotes(text: string, budget: number = DEFAULT_CHUNK_TOKENS): string[] {
	if (text.trim().length === 0) return [];
	const out: string[] = [];
	let current = "";
	for (const line of text.split("\n")) {
		const candidate = current.length === 0 ? line : `${current}\n${line}`;
		if (current.length > 0 && Math.ceil(candidate.length / 4) > budget) {
			out.push(current);
			current = line;
		} else {
			current = candidate;
		}
	}
	if (current.trim().length > 0) out.push(current);
	return out;
}

export interface PreparedNotesImport {
	sourceId: string;
	filePath: string;
	text: string;
	chunks: string[];
	notice?: string;
}

export async function readAndPrepareNotesFile(
	rawPath: string,
	opts?: { chunkTokens?: number; sourceKey?: string },
): Promise<PreparedNotesImport> {
	const resolvedPath = path.resolve(rawPath);
	const fileName = path.basename(resolvedPath);
	if (!IMPORT_EXTENSIONS.test(fileName)) {
		throw new Error(UNSUPPORTED_TYPE_MESSAGE);
	}
	const stat = await fs.stat(resolvedPath);
	if (!stat.isFile()) {
		throw new Error(`Not a regular file: ${resolvedPath}`);
	}
	if (stat.size > MAX_IMPORT_BYTES) {
		throw new Error(`File exceeds 25 MiB limit (${stat.size} bytes).`);
	}
	const bytes = new Uint8Array(await fs.readFile(resolvedPath));
	const sourceKey = opts?.sourceKey?.trim() || resolvedPath;
	const sourceId = sourceIdForPath(sourceKey);
	const chunkTokens = opts?.chunkTokens ?? DEFAULT_CHUNK_TOKENS;

	const isPdf = PDF_MAGIC.every((byte, i) => bytes[i] === byte);
	if (!isPdf) {
		if (bytes.subarray(0, 8192).includes(0)) {
			throw new Error("This file isn't plain text (binary NUL byte detected).");
		}
		const text = new TextDecoder().decode(bytes);
		const chunks = chunkNotes(text, chunkTokens);
		if (chunks.length === 0) {
			throw new Error("This file has no extractable text.");
		}
		return { sourceId, filePath: sourceKey, text, chunks };
	}

	const pdfjs = await loadPdfjs();
	const loadingTask = pdfjs.getDocument({
		data: bytes,
		standardFontDataUrl: standardFontsDir(),
		wasmUrl: pdfWasmDir(),
		verbosity: 0,
	});
	try {
		const doc = await loadingTask.promise;
		if (doc.numPages > MAX_PDF_PAGES) {
			throw new Error(`PDF has ${doc.numPages} pages (max ${MAX_PDF_PAGES}).`);
		}
		const pages = await documentToMarkdown(doc);
		const text = joinPages(pages);
		if (!text.trim()) {
			throw new Error("OCR not supported yet: PDF contains no extractable text.");
		}
		const skipped = pages.filter((p) => p.kind === "image-only").length;
		const omission =
			skipped > 0
				? ` Skipped ${skipped} image-only ${skipped === 1 ? "page" : "pages"}; OCR is not supported.`
				: "";
		const chunks = chunkNotes(text, chunkTokens);
		return {
			sourceId,
			filePath: sourceKey,
			text,
			chunks,
			notice: `Scanned pages may have errors.${omission}`,
		};
	} finally {
		await loadingTask.destroy().catch(() => {});
	}
}

export const MAX_PDF_READ_PAGES = 20;

export async function readPdfPageRange(
	rawPath: string,
	opts?: { startPage?: number; endPage?: number },
): Promise<{
	filePath: string;
	totalPages: number;
	startPage: number;
	endPage: number;
	markdown: string;
	skippedImagePages: number;
}> {
	const resolvedPath = path.resolve(rawPath);
	const stat = await fs.stat(resolvedPath);
	if (!stat.isFile()) {
		throw new Error(`Not a regular file: ${resolvedPath}`);
	}
	if (stat.size > MAX_IMPORT_BYTES) {
		throw new Error(`File exceeds 25 MiB limit (${stat.size} bytes).`);
	}
	const bytes = new Uint8Array(await fs.readFile(resolvedPath));
	if (!PDF_MAGIC.every((byte, i) => bytes[i] === byte)) {
		throw new Error(`Not a valid PDF file: ${resolvedPath}`);
	}

	const pdfjs = await loadPdfjs();
	const loadingTask = pdfjs.getDocument({
		data: bytes,
		standardFontDataUrl: standardFontsDir(),
		wasmUrl: pdfWasmDir(),
		verbosity: 0,
	});
	try {
		const doc = await loadingTask.promise;
		const totalPages = doc.numPages;
		if (totalPages === 0) {
			throw new Error("PDF has 0 pages.");
		}
		const startPage = Math.max(1, Math.min(totalPages, opts?.startPage ?? 1));
		const requestedEnd = opts?.endPage ?? Math.min(totalPages, startPage + MAX_PDF_READ_PAGES - 1);
		const endPage = Math.max(startPage, Math.min(totalPages, requestedEnd));
		if (endPage - startPage + 1 > MAX_PDF_READ_PAGES) {
			throw new Error(
				`Requested ${endPage - startPage + 1} pages (${startPage}-${endPage}); maximum is ${MAX_PDF_READ_PAGES} pages per call.`,
			);
		}
		const pageNumbers: number[] = [];
		for (let p = startPage; p <= endPage; p++) pageNumbers.push(p);
		const pages = await documentToMarkdown(doc, pageNumbers);
		const markdown = joinPages(pages);
		const skippedImagePages = pages.filter((p) => p.kind === "image-only").length;
		return {
			filePath: resolvedPath,
			totalPages,
			startPage,
			endPage,
			markdown,
			skippedImagePages,
		};
	} finally {
		await loadingTask.destroy().catch(() => {});
	}
}
