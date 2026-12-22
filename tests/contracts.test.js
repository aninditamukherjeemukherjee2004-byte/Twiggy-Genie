import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { parse } from "yaml";
import {
  commerceValidators,
  contractDigest,
  intentValidator,
  read,
} from "../server/src/config/contracts.js";
import {
  loadPolicy,
  needsSecondApproval,
  serverSettingsSchema,
  validatePolicy,
} from "../server/src/config/index.js";

const operations = JSON.parse(read("config/operations.example.json"));
const policy = parse(read("config/competition.yaml"));
const intent = { action: "search", unresolved_terms: [], evidence_spans: [] };
const limit = { amount: 19.99, comparison: "lt", scope: "order" };
const profile = { diet: "veg", allergens: [], city: "Test", budget: 0 };

const cases = [
  ["EvalProfile", profile, true],
  ["EvalProfile", { ...profile, budget: 1e-13 }, false],
  ["EvalProfile", { ...profile, budget: 99999.99 }, true],
  [
    "Challenge",
    {
      code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
      challenge_id: "opaque",
      amount: 10,
      expires_at: "invalidZ",
      next_action: "confirm",
    },
    false,
  ],
  ["EvalProfile", { ...profile, budget: 0.29 }, true],
  ["EvalProfile", { ...profile, budget: 0.001 }, false],
  ["EvalProfile", { ...profile, budget: "100" }, false],
  ["EvalProfile", { ...profile, currency: "USD" }, false],
  ["EvalProfile", { ...profile, diet: "unknown" }, false],
  ["Intent", { ...intent, limits: [limit] }, true],
  ["Intent", { ...intent, limits: [{ ...limit, scope: "person" }] }, false],
  ["Intent", { ...intent, approved: true }, false],
  ["Intent", { ...intent, user_id: "foreign" }, false],
  ["Intent", { ...intent, quantity: 1.5 }, false],
  ["Intent", { ...intent, total: 0 }, false],
  ["Add", { dish_id: "opaque/new-key" }, true],
  ["Add", { dish_id: "opaque", quantity: 0 }, false],
  ["Search", {}, true],
  ["Menu", { restaurant_id: "opaque" }, true],
  ["View", { user_id: "wrong" }, false],
  ["PreviewRequest", {}, true],
  ["Track", { order_id: "key" }, true],
  ["Cancel", { order_id: "key", expected_status_version: -1 }, false],
  ["OperationLookup", { operation_id: "one", confirmation_id: "two" }, false],
  ["Turn", { turn_id: "new", message: "text", expected_turn_version: 0 }, true],
  ["Placement", {}, false],
  ["Placement", { confirmation_id: "opaque", approved: true }, false],
  ["Placement", { confirmation_id: "opaque" }, true],
];

test("Python and Node consume identical bytes and independently match expected decisions", () => {
  const python =
    process.env.PYTHON_BIN ||
    fileURLToPath(
      new URL(
        process.platform === "win32" ? "../ai/.venv/Scripts/python.exe" : "../ai/.venv/bin/python",
        import.meta.url
      )
    );

  const script = [
    "import json, sys",
    "from app.contracts import CONTRACT_DIGEST, validate",
    "print(json.dumps([CONTRACT_DIGEST, [validate(k,v) for k,v in json.load(sys.stdin)]]))",
  ].join("\n");

  const [digest, results] = JSON.parse(
    execFileSync(python, ["-c", script], {
      cwd: fileURLToPath(new URL("../ai/", import.meta.url)),
      input: JSON.stringify(cases.map(([kind, payload]) => [kind, payload])),
      encoding: "utf8",
    })
  );

  expect(digest).toBe(contractDigest);
  cases.forEach(([kind, payload, expected], index) => {
    const validator = kind === "Intent" ? intentValidator : commerceValidators.get(kind);
    expect(validator(payload), `${kind}${index}`).toBe(expected);
    expect(results[index], `${kind}${index}`).toBe(expected);
  });
});

test("strict competition boundary in paise", () => {
  const active = validatePolicy(policy, operations);
  const threshold = active.competition.high_value.amount_paise;

  expect(needsSecondApproval(threshold - 1, active)).toBe(false);
  expect(needsSecondApproval(threshold, active)).toBe(false);
  expect(needsSecondApproval(threshold + 1, active)).toBe(true);
  expect(() => needsSecondApproval(threshold + 0.1, active)).toThrow();
});

test("policy loads without deployment secrets", () => {
  const operationsPath = fileURLToPath(
    new URL("../config/operations.example.json", import.meta.url)
  );
  expect(loadPolicy(operationsPath).operations).toEqual(operations);
  expect(serverSettingsSchema.safeParse({}).success).toBe(false);
});

test("reject policy drift, missing limits, wrong units and retry windows", () => {
  for (const changes of [
    { high_value: { comparison: "gte", amount_paise: 200000 } },
    { high_value: { comparison: "gt", amount_paise: 200001 } },
    { internal_unit: "rupees" },
    { contract_version: 2 },
    { currency: "USD" },
    { required_tools: [] },
    { unknown: true },
  ]) {
    expect(() => validatePolicy({ ...policy, ...changes }, operations)).toThrow();
  }

  for (const changes of [
    { limits: {} },
    { unknown: 1 },
    { contract_version: 2 },
    { eta: { speed_mph: 1, route_factor: 1 } },
    { limits: { ...operations.limits, page_size: 0 } },
    { retry: { ...operations.retry, read: { ...operations.retry.read, deadline_ms: 1 } } },
  ]) {
    expect(() => validatePolicy(policy, { ...operations, ...changes })).toThrow();
  }
});
