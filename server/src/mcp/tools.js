import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerCartTools } from "./tools/cart.js";
import { registerOperationTools } from "./tools/operations.js";
import { registerOrderTools } from "./tools/orders.js";
import { registerSearchTools } from "./tools/search.js";
import { createToolWrapper } from "./tools/wrap.js";
import { outputs } from "./schemas/outputs.js";

/**
 * Create a request-scoped McpServer instance bound to the authenticated user and channel.
 * @param {{ user: object, channel: "mcp" | "genie", requestId: string, settings: object }} context
 */
export function createMcpServer({ user, channel, requestId, settings }) {
  const server = new McpServer({ name: "twiggy-genie", version: "1.0.0" });
  const wrap = createToolWrapper(requestId);
  const context = { user, channel, settings, wrap };

  const registry = {
    registerTool(name, config, handler) {
      const outputSchema = outputs[name];
      if (!outputSchema) throw new Error(`Missing output schema for ${name}`);
      return server.registerTool(name, { ...config, outputSchema }, handler);
    },
  };
  registerSearchTools(registry, context);
  registerCartTools(registry, context);
  registerOrderTools(registry, context);
  registerOperationTools(registry, context);

  return server;
}
