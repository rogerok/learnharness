import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createLearnHarnessMcpServer } from "./server.ts";

async function main(): Promise<void> {
	const { server } = createLearnHarnessMcpServer();
	const transport = new StdioServerTransport();
	await server.connect(transport);
}

main().catch((err) => {
	console.error("[learnharness-mcp] fatal error:", err);
	process.exit(1);
});
