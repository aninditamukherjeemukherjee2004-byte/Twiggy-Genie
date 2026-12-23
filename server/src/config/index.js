import "dotenv/config";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { contractDigest, operationsValidator, read } from "./contracts.js";

const competitionSchema = z.strictObject({
  revision: z.string().trim().min(1),
  contract_version: z.literal(1),
  currency: z.literal("INR"),
  internal_unit: z.literal("paise"),
  paise_per_rupee: z.literal(100),
  high_value: z.strictObject({
    comparison: z.literal("gt"),
    amount_paise: z.literal(200_000),
  }),
  minimum_supplied_intents: z.literal(25),
  pricing: z.literal("dish_only"),
  required_tools: z.tuple([
    z.literal("search_restaurants"),
    z.literal("get_menu"),
    z.literal("add_to_cart"),
    z.literal("view_cart"),
    z.literal("preview_order"),
    z.literal("place_order"),
    z.literal("track_order"),
    z.literal("cancel_order"),
  ]),
});

export const serverSettingsSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535),
  CLIENT_ORIGIN: z.url().refine((value) => {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && value === url.origin;
  }),
  MONGODB_DB: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\/.+/),
  JWT_SECRET: z.string().trim().min(32),
  OPERATIONS_FILE: z.string().trim().min(1),
  QDRANT_URL: z.url().optional(),
  QDRANT_API_KEY: z.string().trim().min(1).optional(),
  QDRANT_COLLECTION_NAME: z.string().trim().min(1).optional(),
  AI_SERVICE_URL: z.url().optional(),
});

/**
 * Validate competition and operations policies against invariants.
 * @param {unknown} policy
 * @param {unknown} candidate
 * @returns {{ competition: object, operations: object, contractDigest: string }}
 */
export function validatePolicy(policy, candidate) {
  const competition = competitionSchema.parse(policy);

  if (!operationsValidator(candidate)) {
    throw new Error("Invalid operations policy");
  }

  for (const rule of Object.values(candidate.retry)) {
    if (
      rule.base_delay_ms > rule.max_delay_ms ||
      rule.dependency_timeout_ms > rule.deadline_ms ||
      rule.reconciliation_ms < rule.deadline_ms
    ) {
      throw new Error("Inconsistent retry budget");
    }
  }

  const { auth, database, retry } = candidate;
  if (
    database.selection_timeout_ms > retry.write.deadline_ms ||
    database.ping_timeout_ms > retry.read.deadline_ms ||
    auth.preview_ttl_seconds > Math.min(auth.session_ttl_seconds, auth.token_ttl_seconds)
  ) {
    throw new Error("Inconsistent time limits");
  }

  return { competition, operations: candidate, contractDigest };
}

/**
 * Check whether an order total in paise requires a second high-value approval.
 * @param {number} paise
 * @param {{ competition: { high_value: { amount_paise: number } } }} policy
 * @returns {boolean}
 */
export function needsSecondApproval(paise, policy) {
  if (!Number.isSafeInteger(paise) || paise < 0) {
    throw new Error("Invalid paise amount");
  }

  return paise > policy.competition.high_value.amount_paise;
}

/**
 * Load and validate the competition and operations policy files.
 * @param {string} operationsPath
 * @returns {{ competition: object, operations: object, contractDigest: string }}
 */
export function loadPolicy(operationsPath) {
  const competition = parse(read("config/competition.yaml"));
  const operations = parse(readFileSync(operationsPath, "utf8"), {
    schema: "json",
    maxAliasCount: 0,
  });

  return validatePolicy(competition, operations);
}

/**
 * Load and validate server environment settings and active policy.
 * @returns {object}
 */
export function loadSettings() {
  const result = serverSettingsSchema.safeParse(process.env);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid settings ${fields}`);
  }

  const policy = loadPolicy(result.data.OPERATIONS_FILE);
  return { ...result.data, ...policy };
}
