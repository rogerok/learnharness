import { defineConfig, globalIgnores } from "eslint/config";
import tsParser from "@typescript-eslint/parser";
import importPlugin from "eslint-plugin-import";

/**
 * Enforce layered boundaries:
 * - src/core/** never imports src/store, src/import, or src/mcp
 * - src/import/** never imports src/store or src/mcp
 */
export default defineConfig([
	globalIgnores(["node_modules/**", "data/**", "dist/**", "scripts/**"]),
	{
		files: ["**/*.{js,mjs,ts}"],
		languageOptions: {
			parser: tsParser,
			parserOptions: { ecmaVersion: "latest", sourceType: "module" },
		},
		plugins: { import: importPlugin },
		settings: {
			"import/resolver": { typescript: { alwaysTryTypes: true } },
		},
		rules: {
			"import/no-restricted-paths": [
				"error",
				{
					zones: [
						{
							target: "./src/core",
							from: ["./src/store", "./src/import", "./src/mcp"],
							message: "Pure core never imports IO layers (store/import/mcp).",
						},
						{
							target: "./src/import",
							from: ["./src/store", "./src/mcp"],
							message: "Import converters stay pure and never import store or mcp.",
						},
					],
				},
			],
		},
	},
]);
