import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createServerContext, type McpServerContext } from "./context.ts";
import { registerCognitiveTools } from "./tools/cognitive.ts";
import { registerGraphTools } from "./tools/graph.ts";
import { registerNotesTools } from "./tools/notes.ts";
import { registerPracticeTools } from "./tools/practice.ts";
import { registerSandboxTools } from "./tools/sandbox.ts";
import { registerSessionTools } from "./tools/session.ts";
import { registerTeachingTools } from "./tools/teaching.ts";
import { registerUiResources } from "./ui/resources.ts";

export function createLearnHarnessMcpServer(ctx: McpServerContext = createServerContext()): {
	server: McpServer;
	ctx: McpServerContext;
} {
	const server = new McpServer(
		{
			name: "learnharness",
			version: "1.0.0",
		},
		{
			capabilities: {
				tools: {},
				resources: {},
			},
		},
	);

	registerUiResources(server);
	registerSessionTools(server, ctx);
	registerTeachingTools(server, ctx);
	registerPracticeTools(server, ctx);
	registerGraphTools(server, ctx);
	registerNotesTools(server, ctx);
	registerCognitiveTools(server, ctx);
	registerSandboxTools(server, ctx);

	return { server, ctx };
}
