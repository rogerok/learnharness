import { healEncodedArguments } from "../core/argument-heal.ts";
import { stripModelValueDebris } from "../core/value-debris.ts";

/**
 * Preprocess helper for Zod literal/enum fields.
 * Heals JSON-string-encoded literals (`"\"predict\""` -> `"predict"`) via
 * `healEncodedArguments` and copy-syntax debris (`":predict"`, `` "`predict`" ``)
 * via `stripModelValueDebris`. Passes valid values through untouched and leaves
 * genuinely invalid values for Zod to reject honestly.
 */
export function healEnum(literals: readonly string[]): (raw: unknown) => unknown {
	const propSchema = {
		properties: {
			value: {
				anyOf: literals.map((literal) => ({ const: literal })),
			},
		},
	};
	return (raw: unknown): unknown => {
		if (typeof raw !== "string") return raw;
		if (literals.includes(raw)) return raw;
		const healed = healEncodedArguments({ value: raw }, propSchema) as { value: unknown };
		if (typeof healed.value === "string" && literals.includes(healed.value)) {
			return healed.value;
		}
		const cleaned = stripModelValueDebris(raw);
		if (literals.includes(cleaned)) return cleaned;
		return raw;
	};
}

/**
 * Preprocess helper for nullable Zod enum fields (`rung`, `missClass`).
 * Converts `"null"`, `"none"`, `""` (or JSON-quoted `"\"null\""`) to `null`,
 * and otherwise applies `healEnum`.
 */
export function healNullableEnum(literals: readonly string[]): (raw: unknown) => unknown {
	const enumHealer = healEnum(literals);
	const propSchema = {
		properties: {
			value: {
				anyOf: [{ type: "null" }, ...literals.map((literal) => ({ const: literal }))],
			},
		},
	};
	return (raw: unknown): unknown => {
		if (raw === null || raw === undefined) return raw;
		if (typeof raw !== "string") return raw;
		const trimmed = raw.trim().toLowerCase();
		if (trimmed === "null" || trimmed === "none" || trimmed === "") return null;
		const healed = healEncodedArguments({ value: raw }, propSchema) as { value: unknown };
		if (healed.value === null) return null;
		if (typeof healed.value === "string" && literals.includes(healed.value)) {
			return healed.value;
		}
		const cleaned = stripModelValueDebris(raw);
		const cleanedLower = cleaned.toLowerCase();
		if (cleanedLower === "null" || cleanedLower === "none" || cleanedLower === "") return null;
		return enumHealer(cleaned);
	};
}

const BOOL_SCHEMA = {
	properties: {
		value: { type: "boolean" },
	},
};

/**
 * Preprocess helper for boolean fields (`multiSelect`, `retest`, `dontKnow`, `dismissed`).
 * Converts `"true"` / `"false"` (including quoted/debris forms) to boolean.
 */
export function healBoolean(raw: unknown): unknown {
	if (typeof raw !== "string") return raw;
	const healed = healEncodedArguments({ value: raw }, BOOL_SCHEMA) as { value: unknown };
	if (typeof healed.value === "boolean") return healed.value;
	const cleaned = stripModelValueDebris(raw).toLowerCase();
	if (cleaned === "true") return true;
	if (cleaned === "false") return false;
	return raw;
}

const NUMBER_SCHEMA = {
	properties: {
		value: { type: "number" },
	},
};

/**
 * Preprocess helper for numeric fields (`confidence`, `limit`, `chunkTokens`, `offset`).
 * Converts numeric strings like `"70"` to `70`.
 */
export function healNumber(raw: unknown): unknown {
	if (typeof raw !== "string") return raw;
	const healed = healEncodedArguments({ value: raw }, NUMBER_SCHEMA) as { value: unknown };
	if (typeof healed.value === "number" && Number.isFinite(healed.value)) return healed.value;
	const cleaned = stripModelValueDebris(raw);
	if (/^-?\d+(?:\.\d+)?$/.test(cleaned)) {
		const n = Number(cleaned);
		if (Number.isFinite(n)) return n;
	}
	return raw;
}

/**
 * Preprocess helper for structured array/object fields (`options`, `assessment`,
 * `findings`, `verdicts`, `propositions`, `requests`, `values`, `choiceLetters`,
 * `selectedNodeIds`, `positions`). Parses JSON strings safely, falling back to
 * the raw value on parse failure.
 */
export function healJson<T = unknown>(): (raw: unknown) => unknown {
	return (raw: unknown): unknown => {
		if (typeof raw !== "string") return raw;
		try {
			return JSON.parse(raw) as T;
		} catch {
			return raw;
		}
	};
}

/**
 * Preprocess helper for `correctAnswer` which may be a string or string[].
 * Parses JSON-encoded arrays (`'["a", "b"]'`) and JSON-double-encoded strings,
 * leaving plain string values untouched.
 */
export function healCorrectAnswer(raw: unknown): unknown {
	if (typeof raw !== "string") return raw;
	const t = raw.trim();
	if ((t.startsWith("[") && t.endsWith("]")) || (t.startsWith("\"") && t.endsWith("\""))) {
		try {
			const parsed: unknown = JSON.parse(t);
			if (Array.isArray(parsed) || typeof parsed === "string") return parsed;
		} catch {
			// leave as literal string
		}
	}
	return raw;
}
