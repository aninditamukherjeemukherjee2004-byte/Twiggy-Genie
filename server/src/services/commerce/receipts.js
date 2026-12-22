import { createHash } from "node:crypto";
import { OperationReceipt } from "../../models/index.js";

function sortKeys(value) {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys(value[key])])
    );
  }
  return value;
}

/**
 * Compute a canonical SHA-256 fingerprint of a request payload.
 * @param {unknown} payload
 * @returns {string}
 */
export function canonicalFingerprint(payload) {
  return createHash("sha256")
    .update(JSON.stringify(sortKeys(payload)))
    .digest("hex");
}

/**
 * Look up an existing operation receipt and verify its fingerprint.
 * @param {import("mongoose").Types.ObjectId} userId
 * @param {string} operationType
 * @param {string} operationId
 * @param {string} fingerprint
 * @param {import("mongoose").ClientSession} [session]
 */
export async function lookupReceipt(userId, operationType, operationId, fingerprint, session) {
  const existing = await OperationReceipt.findOne(
    { userId, operationType, operationId },
    null,
    { session }
  );

  if (!existing) {
    return null;
  }

  if (existing.fingerprint !== fingerprint) {
    throw Object.assign(new Error("Operation key reused with different payload"), {
      status: 409,
      code: "OPERATION_FINGERPRINT_MISMATCH",
      recoveryAction: "Generate a new operation_id for a different request.",
    });
  }

  return existing;
}

/**
 * Persist an operation receipt within the current transaction or standalone.
 * @param {object} params
 * @param {import("mongoose").ClientSession} [session]
 */
export async function storeReceipt(
  { userId, operationType, operationId, fingerprint, status, resultingRevision, result, ttlMs },
  session
) {
  await OperationReceipt.create(
    [
      {
        userId,
        operationType,
        operationId,
        fingerprint,
        status,
        resultingRevision,
        result,
        expiresAt: new Date(Date.now() + ttlMs),
      },
    ],
    { session }
  );
}
