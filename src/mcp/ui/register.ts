import { RESOURCE_URI_META_KEY } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer, RegisteredTool, ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnySchema, ZodRawShapeCompat } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";

export function registerUiTool<
	InputArgs extends undefined | ZodRawShapeCompat | AnySchema = undefined,
	OutputArgs extends ZodRawShapeCompat | AnySchema = ZodRawShapeCompat,
>(
	server: McpServer,
	name: string,
	config: {
		title?: string;
		description?: string;
		inputSchema?: InputArgs;
		outputSchema?: OutputArgs;
		annotations?: ToolAnnotations;
		_meta: {
			ui: {
				resourceUri: string;
				visibility?: Array<"model" | "app">;
			};
			[key: string]: unknown;
		};
	},
	cb: ToolCallback<InputArgs>,
): RegisteredTool {
	const meta = {
		...config._meta,
		[RESOURCE_URI_META_KEY]: config._meta.ui.resourceUri,
	};
	return server.registerTool(name, { ...config, _meta: meta }, cb);
}
