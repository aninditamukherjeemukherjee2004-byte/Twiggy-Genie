import { toolError, toolSuccess } from "../results.js";

/**
 * Create a request-scoped wrapper that validates arguments with a Zod schema
 * and formats the result or error into an MCP tool response.
 * @param {string} requestId
 */
export function createToolWrapper(requestId) {
  return (schema, handler) => async (args) => {
    try {
      const parsed = schema.parse(args ?? {});
      return toolSuccess(await handler(parsed));
    } catch (err) {
      return toolError(err, requestId);
    }
  };
}
