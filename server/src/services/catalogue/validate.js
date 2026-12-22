import { z } from "zod";

const text = z.string().trim().min(1);
const count = z.int().positive();

export const restaurantSchema = z.strictObject({
  id: text,
  name: text,
  city: text,
  cuisine: text,
  description: z.string().optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5).nullable(),
  open_hours: z.string().nullable(),
  is_open: z.boolean(),
  price_band: z.int().positive().nullable(),
});

export const dishSchema = z
  .strictObject({
    id: text,
    restaurant_id: text,
    name: text,
    veg_type: z.enum(["veg", "egg", "nonveg"]).nullable(),
    jain_friendly: z.boolean().nullable(),
    spice_level: z.int().min(0).nullable(),
    allergens: z.array(text).nullable(),
    price_paise: count,
    prep_minutes: z.number().nonnegative().nullable(),
    rating: z.number().min(0).max(5).nullable(),
  })
  .refine(
    (dish) => !dish.jain_friendly || dish.veg_type === "veg",
    "Conflicting Jain classification"
  );

const tableSchema = (fields) =>
  z.strictObject({
    member: text,
    format: z.enum(["json", "csv"]),
    fields: z.strictObject(fields),
  });

const buildFieldMap = (...names) => Object.fromEntries(names.map((name) => [name, text]));

export const manifestSchema = z.strictObject({
  source: text,
  mapping_version: text,
  currency: z.literal("INR"),
  price_unit: z.enum(["rupees", "paise"]),
  prep_unit: z.enum(["minutes", "seconds"]),
  csv: z.strictObject({
    delimiter: z.string().length(1),
    allergens_separator: text,
    true_value: text,
    false_value: text,
  }),
  restaurants: tableSchema(
    buildFieldMap(
      "id",
      "name",
      "city",
      "cuisine",
      "description",
      "lat",
      "lng",
      "rating",
      "open_hours",
      "is_open",
      "price_band"
    )
  ),
  dishes: tableSchema(
    buildFieldMap(
      "id",
      "restaurant_id",
      "name",
      "veg_type",
      "jain_friendly",
      "spice_level",
      "allergens",
      "price",
      "prep_minutes",
      "rating"
    )
  ),
  archive_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  expected_counts: z.strictObject({ restaurants: count, dishes: count }).optional(),
  limits: z.strictObject({
    archive_bytes: count,
    expanded_bytes: count,
    entries: count,
    rows_per_table: count,
    csv_record_bytes: count,
  }),
});

/**
 * Verify uniqueness of restaurant/dish IDs and referential integrity of dishes.
 * @param {Array<{ id: string }>} restaurants
 * @param {Array<{ id: string, restaurant_id: string }>} dishes
 */
export function validateLinks(restaurants, dishes) {
  const venueIds = new Set(restaurants.map((row) => row.id));
  if (
    venueIds.size !== restaurants.length ||
    new Set(dishes.map((row) => row.id)).size !== dishes.length
  ) {
    throw new Error("Duplicate catalogue ID");
  }

  if (dishes.some((row) => !venueIds.has(row.restaurant_id))) {
    throw new Error("Orphan dish");
  }
}
