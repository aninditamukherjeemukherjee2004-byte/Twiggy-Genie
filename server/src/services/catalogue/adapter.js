import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { parse } from "csv-parse/sync";
import yauzl from "yauzl";
import { z } from "zod";
import { dishSchema, restaurantSchema, validateLinks } from "./validate.js";

async function readArchive(path, manifest) {
  const file = await open(path, "r");
  let bytes;

  try {
    const { size } = await file.stat();
    if (size > manifest.limits.archive_bytes) {
      throw new Error("Archive exceeds byte limit");
    }

    bytes = Buffer.alloc(size);
    const { bytesRead } = await file.read(bytes, 0, size, 0);
    if (bytesRead !== size || (await file.stat()).size !== size) {
      throw new Error("Archive changed during read");
    }
  } finally {
    await file.close();
  }

  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== manifest.archive_sha256) {
    throw new Error("Archive checksum mismatch");
  }

  const selected = new Set([manifest.restaurants.member, manifest.dishes.member]);
  if (selected.size !== 2) {
    throw new Error("Tables must use distinct members");
  }

  const contents = new Map();
  const zip = await yauzl.fromBufferPromise(bytes, { strictFileNames: true });
  let expandedBytes = 0;

  try {
    if (zip.entryCount > manifest.limits.entries) {
      throw new Error("Archive exceeds entry limit");
    }

    for await (const entry of zip.eachEntry()) {
      expandedBytes += entry.uncompressedSize;
      if (expandedBytes > manifest.limits.expanded_bytes) {
        throw new Error("Archive exceeds expansion limit");
      }

      if (!selected.has(entry.fileName)) {
        continue;
      }

      if (contents.has(entry.fileName)) {
        throw new Error("Duplicate archive member");
      }

      const chunks = [];
      const stream = await zip.openReadStreamPromise(entry);
      for await (const chunk of stream) {
        chunks.push(chunk);
      }

      contents.set(
        entry.fileName,
        new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))
      );
    }
  } finally {
    zip.close();
  }

  if (contents.size !== selected.size) {
    throw new Error("Missing archive member");
  }

  return contents;
}

function parseTable(raw, table, manifest) {
  const fieldNames = Object.values(table.fields);
  if (new Set(fieldNames).size !== fieldNames.length) {
    throw new Error("Ambiguous field mapping");
  }

  const rows =
    table.format === "json"
      ? JSON.parse(raw)
      : parse(raw, {
          delimiter: manifest.csv.delimiter,
          max_record_size: manifest.limits.csv_record_bytes,
          columns(headers) {
            if (
              new Set(headers).size !== headers.length ||
              !fieldNames.every((key) => headers.includes(key))
            ) {
              throw new Error("Missing or duplicate CSV headers");
            }
            return headers;
          },
        });

  if (!Array.isArray(rows) || !rows.length || rows.length > manifest.limits.rows_per_table) {
    throw new Error("Invalid catalogue row count");
  }

  return rows.map((row) => {
    const record = z.record(z.string(), z.unknown()).parse(row);
    return Object.fromEntries(
      Object.entries(table.fields).map(([key, header]) => [
        key,
        Object.hasOwn(record, header) ? record[header] : undefined,
      ])
    );
  });
}

function convertCsvScalars(row, format, numbers, flags, csvConfig) {
  for (const key of numbers) {
    const value = row[key];
    if (value == null || (format === "csv" && value === "")) {
      row[key] = null;
    } else if (format === "csv" && typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value)) {
      row[key] = Number(value);
    }
  }

  for (const key of flags) {
    const value = row[key];
    if (value == null || (format === "csv" && value === "")) {
      row[key] = null;
    } else if (format === "csv" && value === csvConfig.true_value) {
      row[key] = true;
    } else if (format === "csv" && value === csvConfig.false_value) {
      row[key] = false;
    }
  }

  return row;
}

/**
 * Parse and normalize restaurant and dish tables according to a source manifest.
 * @param {string} restaurantsText
 * @param {string} dishesText
 * @param {object} manifest
 * @returns {{ restaurants: Array<object>, dishes: Array<object> }}
 */
export function normalizeTables(restaurantsText, dishesText, manifest) {
  if (manifest.csv.true_value === manifest.csv.false_value) {
    throw new Error("Ambiguous boolean mapping");
  }

  const restaurants = parseTable(restaurantsText, manifest.restaurants, manifest).map((row) => {
    convertCsvScalars(
      row,
      manifest.restaurants.format,
      ["lat", "lng", "rating", "price_band"],
      ["is_open"],
      manifest.csv
    );
    row.open_hours ??= null;
    if (row.description == null) {
      delete row.description;
    }
    return restaurantSchema.parse(row);
  });

  const dishes = parseTable(dishesText, manifest.dishes, manifest).map((row) => {
    const { price, ...fields } = row;
    const rawPrice =
      manifest.dishes.format === "csv" && typeof price === "string"
        ? price
        : typeof price === "number"
          ? String(price)
          : "";

    const pattern = manifest.price_unit === "rupees" ? /^\d+(?:\.\d{1,2})?$/ : /^\d+$/;
    if (!pattern.test(rawPrice)) {
      throw new Error("Invalid price or precision");
    }

    const [whole, fraction = ""] = rawPrice.split(".");
    const paise =
      manifest.price_unit === "rupees" ? BigInt(whole + fraction.padEnd(2, "0")) : BigInt(whole);

    convertCsvScalars(
      fields,
      manifest.dishes.format,
      ["rating", "spice_level", "prep_minutes"],
      ["jain_friendly"],
      manifest.csv
    );

    if (manifest.prep_unit === "seconds" && typeof fields.prep_minutes === "number") {
      fields.prep_minutes /= 60;
    }

    fields.veg_type ??= null;
    if (manifest.dishes.format === "csv" && typeof fields.allergens === "string") {
      fields.allergens = fields.allergens
        ? fields.allergens.split(manifest.csv.allergens_separator)
        : [];
    }
    fields.allergens ??= null;

    return dishSchema.parse({ ...fields, price_paise: Number(paise) });
  });

  validateLinks(restaurants, dishes);

  if (
    manifest.expected_counts &&
    (restaurants.length !== manifest.expected_counts.restaurants ||
      dishes.length !== manifest.expected_counts.dishes)
  ) {
    throw new Error("Release count mismatch");
  }

  return { restaurants, dishes };
}

/**
 * Read, verify, and normalize a zipped catalogue archive.
 * @param {string} path
 * @param {object} manifest
 * @returns {Promise<{ restaurants: Array<object>, dishes: Array<object> }>}
 */
export async function readCatalogue(path, manifest) {
  const contents = await readArchive(path, manifest);
  return normalizeTables(
    contents.get(manifest.restaurants.member),
    contents.get(manifest.dishes.member),
    manifest
  );
}
