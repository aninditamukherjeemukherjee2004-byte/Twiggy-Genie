import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import addFormats from "ajv-formats";
import { Ajv2020 } from "ajv/dist/2020.js";

export const root = new URL("../../../", import.meta.url);

/**
 * Read a UTF-8 file relative to the repository root.
 * @param {string} path
 * @returns {string}
 */
export function read(path) {
  return readFileSync(new URL(path, root), "utf8");
}

// Check decimal divisibility without binary rounding or an epsilon that admits sub-paise values.
function parseDecimal(value) {
  const [mantissa, power] = String(value).split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  return {
    digits: BigInt(whole + fraction),
    exponent: Number(power ?? 0) - fraction.length,
  };
}

const ajv = new Ajv2020({
  strict: true,
  strictTypes: false,
  strictRequired: false,
  ownProperties: true,
});

ajv.removeKeyword("multipleOf").addKeyword({
  keyword: "multipleOf",
  type: "number",
  schemaType: "number",
  validate(step, input) {
    if (!Number.isFinite(input)) {
      return false;
    }

    const a = parseDecimal(input);
    const b = parseDecimal(step);
    const shift = a.exponent - b.exponent;

    return (
      (a.digits * 10n ** BigInt(Math.max(0, shift))) %
        (b.digits * 10n ** BigInt(Math.max(0, -shift))) ===
      0n
    );
  },
});

addFormats.default(ajv);

const commerce = read("contracts/commerce.schema.json");
const intent = read("contracts/intent.schema.json");

export const contractDigest = createHash("sha256").update(commerce).update(intent).digest("hex");

const registry = JSON.parse(commerce);
ajv.addSchema(registry);

export const intentValidator = ajv.compile(JSON.parse(intent));

export const commerceValidators = new Map(
  Object.keys(registry.$defs).map((name) => [
    name,
    ajv.compile({ $ref: `${registry.$id}#/$defs/${name}` }),
  ])
);

export const operationsValidator = ajv.compile(JSON.parse(read("config/operations.schema.json")));
