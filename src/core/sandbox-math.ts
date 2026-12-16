/**
 * Safe, zero-eval recursive-descent math expression evaluator for CSP-locked
 * interactive MCP App sandboxes.
 *
 * Supports:
 *   - Numbers (int, float, scientific notation e.g. 1e-3)
 *   - Variables (alphanumeric + underscore, plus constants pi, e)
 *   - Arithmetic: +, -, *, /, %, ^ (right-associative power), unary +/-/!
 *   - Comparisons: <, <=, >, >=, ==, !=
 *   - Logical: &&, ||
 *   - Ternary conditional: cond ? thenExpr : elseExpr
 *   - Safe math functions: sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh,
 *     exp, log (natural), ln, log10, log2, sqrt, cbrt, abs, sign, floor, ceil, round,
 *     min, max, pow, clamp, sigmoid, lerp
 *
 * Pure and browser-safe — zero eval, zero Function constructor, zero IO.
 */

type TokenType =
	| "num"
	| "ident"
	| "op"
	| "lparen"
	| "rparen"
	| "comma"
	| "question"
	| "colon"
	| "eof";

interface Token {
	type: TokenType;
	value: string;
}

const CONSTANTS: Record<string, number> = {
	pi: Math.PI,
	PI: Math.PI,
	e: Math.E,
	E: Math.E,
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
	sin: (x = 0) => Math.sin(x),
	cos: (x = 0) => Math.cos(x),
	tan: (x = 0) => Math.tan(x),
	asin: (x = 0) => Math.asin(x),
	acos: (x = 0) => Math.acos(x),
	atan: (x = 0) => Math.atan(x),
	atan2: (y = 0, x = 1) => Math.atan2(y, x),
	sinh: (x = 0) => Math.sinh(x),
	cosh: (x = 0) => Math.cosh(x),
	tanh: (x = 0) => Math.tanh(x),
	exp: (x = 0) => Math.exp(x),
	log: (x = 1) => Math.log(x),
	ln: (x = 1) => Math.log(x),
	log10: (x = 1) => Math.log10(x),
	log2: (x = 1) => Math.log2(x),
	sqrt: (x = 0) => Math.sqrt(x),
	cbrt: (x = 0) => Math.cbrt(x),
	abs: (x = 0) => Math.abs(x),
	sign: (x = 0) => Math.sign(x),
	floor: (x = 0) => Math.floor(x),
	ceil: (x = 0) => Math.ceil(x),
	round: (x = 0) => Math.round(x),
	min: (...xs) => (xs.length > 0 ? Math.min(...xs) : 0),
	max: (...xs) => (xs.length > 0 ? Math.max(...xs) : 0),
	pow: (a = 0, b = 1) => Math.pow(a, b),
	clamp: (x = 0, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x)),
	sigmoid: (x = 0) => 1 / (1 + Math.exp(-x)),
	lerp: (a = 0, b = 1, t = 0.5) => a + (b - a) * t,
};

function tokenize(source: string): Token[] {
	const tokens: Token[] = [];
	let i = 0;
	const n = source.length;

	while (i < n) {
		const ch = source[i]!;
		if (/\s/.test(ch)) {
			i += 1;
			continue;
		}

		// Two-character operators
		const two = source.slice(i, i + 2);
		if (
			two === "<=" ||
			two === ">=" ||
			two === "==" ||
			two === "!=" ||
			two === "&&" ||
			two === "||" ||
			two === "**"
		) {
			tokens.push({ type: "op", value: two === "**" ? "^" : two });
			i += 2;
			continue;
		}

		// Numbers (including .5 and 1.2e-3)
		if (/[0-9]/.test(ch) || (ch === "." && i + 1 < n && /[0-9]/.test(source[i + 1]!))) {
			const start = i;
			while (i < n && /[0-9]/.test(source[i]!)) i += 1;
			if (i < n && source[i] === ".") {
				i += 1;
				while (i < n && /[0-9]/.test(source[i]!)) i += 1;
			}
			if (i < n && (source[i] === "e" || source[i] === "E")) {
				const expPos = i;
				i += 1;
				if (i < n && (source[i] === "+" || source[i] === "-")) i += 1;
				const digitStart = i;
				while (i < n && /[0-9]/.test(source[i]!)) i += 1;
				if (i === digitStart) i = expPos;
			}
			tokens.push({ type: "num", value: source.slice(start, i) });
			continue;
		}

		// Identifiers
		if (/[A-Za-z_]/.test(ch)) {
			const start = i;
			while (i < n && /[A-Za-z0-9_]/.test(source[i]!)) i += 1;
			tokens.push({ type: "ident", value: source.slice(start, i) });
			continue;
		}

		if (ch === "(") {
			tokens.push({ type: "lparen", value: ch });
			i += 1;
		} else if (ch === ")") {
			tokens.push({ type: "rparen", value: ch });
			i += 1;
		} else if (ch === ",") {
			tokens.push({ type: "comma", value: ch });
			i += 1;
		} else if (ch === "?") {
			tokens.push({ type: "question", value: ch });
			i += 1;
		} else if (ch === ":") {
			tokens.push({ type: "colon", value: ch });
			i += 1;
		} else if ("+-*/%^<>!".includes(ch)) {
			tokens.push({ type: "op", value: ch });
			i += 1;
		} else {
			throw new Error(`Unexpected character "${ch}" in expression "${source}"`);
		}
	}

	tokens.push({ type: "eof", value: "" });
	return tokens;
}

class ExprParser {
	private pos = 0;
	private readonly tokens: Token[];
	private readonly vars: Readonly<Record<string, number>>;

	constructor(tokens: Token[], vars: Readonly<Record<string, number>>) {
		this.tokens = tokens;
		this.vars = vars;
	}

	private peek(): Token {
		return this.tokens[this.pos] ?? { type: "eof", value: "" };
	}

	private consume(): Token {
		const t = this.peek();
		this.pos += 1;
		return t;
	}

	parse(): number {
		const val = this.parseTernary();
		if (this.peek().type !== "eof") {
			throw new Error(`Unexpected token "${this.peek().value}"`);
		}
		return val;
	}

	private parseTernary(): number {
		const cond = this.parseOr();
		if (this.peek().type === "question") {
			this.consume();
			const thenVal = this.parseTernary();
			if (this.peek().type !== "colon") {
				throw new Error("Expected ':' in ternary expression");
			}
			this.consume();
			const elseVal = this.parseTernary();
			return cond !== 0 && Number.isFinite(cond) ? thenVal : elseVal;
		}
		return cond;
	}

	private parseOr(): number {
		let left = this.parseAnd();
		while (this.peek().type === "op" && this.peek().value === "||") {
			this.consume();
			const right = this.parseAnd();
			left = left !== 0 || right !== 0 ? 1 : 0;
		}
		return left;
	}

	private parseAnd(): number {
		let left = this.parseEquality();
		while (this.peek().type === "op" && this.peek().value === "&&") {
			this.consume();
			const right = this.parseEquality();
			left = left !== 0 && right !== 0 ? 1 : 0;
		}
		return left;
	}

	private parseEquality(): number {
		let left = this.parseComparison();
		while (this.peek().type === "op" && (this.peek().value === "==" || this.peek().value === "!=")) {
			const op = this.consume().value;
			const right = this.parseComparison();
			left = op === "==" ? (Math.abs(left - right) < 1e-12 ? 1 : 0) : Math.abs(left - right) >= 1e-12 ? 1 : 0;
		}
		return left;
	}

	private parseComparison(): number {
		let left = this.parseAdditive();
		while (
			this.peek().type === "op" &&
			(this.peek().value === "<" ||
				this.peek().value === "<=" ||
				this.peek().value === ">" ||
				this.peek().value === ">=")
		) {
			const op = this.consume().value;
			const right = this.parseAdditive();
			if (op === "<") left = left < right ? 1 : 0;
			else if (op === "<=") left = left <= right ? 1 : 0;
			else if (op === ">") left = left > right ? 1 : 0;
			else left = left >= right ? 1 : 0;
		}
		return left;
	}

	private parseAdditive(): number {
		let left = this.parseMultiplicative();
		while (this.peek().type === "op" && (this.peek().value === "+" || this.peek().value === "-")) {
			const op = this.consume().value;
			const right = this.parseMultiplicative();
			left = op === "+" ? left + right : left - right;
		}
		return left;
	}

	private parseMultiplicative(): number {
		let left = this.parseUnary();
		while (
			this.peek().type === "op" &&
			(this.peek().value === "*" || this.peek().value === "/" || this.peek().value === "%")
		) {
			const op = this.consume().value;
			const right = this.parseUnary();
			if (op === "*") left = left * right;
			else if (op === "/") left = right === 0 ? Number.NaN : left / right;
			else left = right === 0 ? Number.NaN : left % right;
		}
		return left;
	}

	private parseUnary(): number {
		if (this.peek().type === "op" && (this.peek().value === "+" || this.peek().value === "-" || this.peek().value === "!")) {
			const op = this.consume().value;
			const val = this.parseUnary();
			if (op === "+") return val;
			if (op === "-") return -val;
			return val === 0 ? 1 : 0;
		}
		return this.parsePower();
	}

	private parsePower(): number {
		const base = this.parsePrimary();
		if (this.peek().type === "op" && this.peek().value === "^") {
			this.consume();
			const exp = this.parseUnary();
			return Math.pow(base, exp);
		}
		return base;
	}

	private parsePrimary(): number {
		const t = this.peek();

		if (t.type === "num") {
			this.consume();
			const n = Number(t.value);
			if (!Number.isFinite(n)) throw new Error(`Invalid number "${t.value}"`);
			return n;
		}

		if (t.type === "ident") {
			this.consume();
			if (this.peek().type === "lparen") {
				const fn = FUNCTIONS[t.value];
				if (!fn) throw new Error(`Unknown function "${t.value}"`);
				this.consume(); // (
				const args: number[] = [];
				if (this.peek().type !== "rparen") {
					args.push(this.parseTernary());
					while (this.peek().type === "comma") {
						this.consume();
						args.push(this.parseTernary());
					}
				}
				if (this.peek().type !== "rparen") {
					throw new Error(`Expected ')' after arguments to ${t.value}`);
				}
				this.consume(); // )
				return fn(...args);
			}
			if (Object.hasOwn(this.vars, t.value)) {
				return this.vars[t.value]!;
			}
			if (Object.hasOwn(CONSTANTS, t.value)) {
				return CONSTANTS[t.value]!;
			}
			throw new Error(`Unknown variable "${t.value}"`);
		}

		if (t.type === "lparen") {
			this.consume();
			const val = this.parseTernary();
			if (this.peek().type !== "rparen") {
				throw new Error("Expected ')'");
			}
			this.consume();
			return val;
		}

		throw new Error(`Unexpected token "${t.value || "EOF"}"`);
	}
}

/**
 * Safely evaluate a math expression with given variable bindings.
 * Returns `NaN` for domain errors (e.g. division by zero, sqrt of negative).
 * Throws on syntax errors or unknown functions/variables.
 */
export function evaluateMathExpression(
	expr: string,
	vars: Readonly<Record<string, number>> = {},
): number {
	const trimmed = expr.trim();
	if (!trimmed) throw new Error("Expression is empty");
	if (trimmed.length > 500) throw new Error("Expression exceeds 500 character limit");
	const tokens = tokenize(trimmed);
	return new ExprParser(tokens, vars).parse();
}

/**
 * Validate an expression against sample variable bindings without throwing.
 */
export function validateMathExpression(
	expr: string,
	sampleVars: Readonly<Record<string, number>>,
): { ok: true } | { ok: false; error: string } {
	try {
		evaluateMathExpression(expr, sampleVars);
		return { ok: true };
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : String(err) };
	}
}
