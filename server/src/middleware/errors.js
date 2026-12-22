import { randomUUID } from "node:crypto";
import { ZodError } from "zod";

const ERROR_DEFAULTS = {
  400: {
    code: "BAD_REQUEST",
    safe_message: "Invalid request body",
    retryable: false,
    recovery_action: "Correct the request fields and retry.",
  },
  409: {
    code: "CONFLICT",
    safe_message: "Resource state conflict",
    retryable: false,
    recovery_action: "Reload the latest state and retry.",
  },
  413: {
    code: "PAYLOAD_TOO_LARGE",
    safe_message: "Request payload exceeds limit",
    retryable: false,
    recovery_action: "Reduce request size and retry.",
  },
  415: {
    code: "UNSUPPORTED_MEDIA_TYPE",
    safe_message: "Unsupported content type",
    retryable: false,
    recovery_action: "Send application/json.",
  },
  422: {
    code: "UNPROCESSABLE_ENTITY",
    safe_message: "Request cannot be processed",
    retryable: false,
    recovery_action: "Adjust the request values and retry.",
  },
  500: {
    code: "INTERNAL_ERROR",
    safe_message: "Internal server error",
    retryable: true,
    recovery_action: "Retry the request shortly.",
  },
  503: {
    code: "SERVICE_UNAVAILABLE",
    safe_message: "Catalogue unavailable",
    retryable: true,
    recovery_action: "Retry after service recovery.",
  },
};

/**
 * Express error-handling middleware for validation and HTTP errors.
 * @type {import("express").ErrorRequestHandler}
 */
export function errorHandler(err, _req, res, _next) {
  const requestId = res.locals.requestId ?? randomUUID();

  if (err instanceof ZodError) {
    res.status(400).json({
      code: "VALIDATION_ERROR",
      safe_message: "Invalid input",
      retryable: false,
      request_id: requestId,
      recovery_action: "Fix the invalid fields and retry.",
      field_errors: err.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`),
    });
    return;
  }

  const status = [400, 403, 404, 409, 413, 415, 422, 503].includes(err?.status) ? err.status : 500;
  const fallback = ERROR_DEFAULTS[status] ?? ERROR_DEFAULTS[500];

  res.status(status).json({
    code: typeof err?.code === "string" ? err.code : fallback.code,
    safe_message:
      status !== 500 && typeof err?.message === "string" && err.message ? err.message : fallback.safe_message,
    retryable: typeof err?.retryable === "boolean" ? err.retryable : fallback.retryable,
    request_id: requestId,
    recovery_action:
      typeof err?.recoveryAction === "string" ? err.recoveryAction : fallback.recovery_action,
    ...(typeof err?.currentVersion === "number" ? { current_version: err.currentVersion } : {}),
  });
}
