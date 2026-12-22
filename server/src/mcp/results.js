import { randomUUID } from "node:crypto";
import { ZodError } from "zod";

/**
 * Wrap a successful tool result with both text JSON and structuredContent.
 * @param {object} payload
 */
export function toolSuccess(payload) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

/**
 * Convert a domain or validation error into a typed MCP tool error (isError: true).
 * @param {unknown} err
 * @param {string} [requestId]
 */
export function toolError(err, requestId = randomUUID()) {
  let errorPayload;

  if (err instanceof ZodError) {
    errorPayload = {
      code: "VALIDATION_ERROR",
      safe_message: "Invalid tool arguments",
      retryable: false,
      request_id: requestId,
      recovery_action: "Correct the tool arguments and retry.",
      field_errors: err.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`),
    };
  } else if (err instanceof Error) {
    errorPayload = {
      code: typeof err.code === "string" ? err.code : "TOOL_ERROR",
      safe_message: err.message || "Tool execution failed",
      retryable: typeof err.retryable === "boolean" ? err.retryable : false,
      request_id: requestId,
      recovery_action:
        typeof err.recoveryAction === "string"
          ? err.recoveryAction
          : "Review the error and retry with valid state.",
      ...(typeof err.currentVersion === "number" ? { current_version: err.currentVersion } : {}),
    };
  } else {
    errorPayload = {
      code: "TOOL_ERROR",
      safe_message: "Tool execution failed",
      retryable: false,
      request_id: requestId,
      recovery_action: "Retry with valid state.",
    };
  }

  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(errorPayload) }],
    structuredContent: errorPayload,
  };
}
