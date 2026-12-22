import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";
import { parse } from "yaml";
import { catalogueCollections } from "../../../src/db/indexes.js";
import { normalizeTables } from "../../../src/services/catalogue/adapter.js";
import {
  activateCatalogue,
  activeCatalogue,
  stageCatalogue,
} from "../../../src/services/catalogue/publish.js";
import { manifestSchema } from "../../../src/services/catalogue/validate.js";

/**
 * Run integration assertions for catalogue staging, activation, and normalization.
 * @param {string} baseUrl
 * @returns {Promise<void>}
 */
export async function checkCatalogue(baseUrl) {
  const root = new URL("../../../../", import.meta.url);
  const manifest = manifestSchema.parse(
    parse(await readFile(new URL("config/sources/twiggy.yaml", root), "utf8"))
  );
  const archive = fileURLToPath(new URL("server/data/raw/twiggy.zip", root));
  const readRaw = async (kind) =>
    JSON.parse(await readFile(new URL(`server/data/raw/${manifest[kind].member}`, root), "utf8"));

  const venues = await readRaw("restaurants");
  const dishes = await readRaw("dishes");
  const venue = venues.find((restaurant) => restaurant.is_open);
  const orderable = dishes.filter(
    (dish) => dish.restaurant_id === venue.id && dish.veg_type === "veg"
  );
  expect(orderable.length).toBeGreaterThan(0);

  const mintToken = () =>
    fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: [],
        city: venue.city,
        budget: Math.max(...orderable.map((dish) => dish.price)),
      }),
    });
  expect((await mintToken()).status).toBe(422);

  const [first, repeated] = await Promise.all([
    stageCatalogue(archive, manifest),
    stageCatalogue(archive, manifest),
  ]);
  expect(repeated).toEqual(first);
  expect(await stageCatalogue(archive, manifest)).toEqual(first);

  const db = catalogueCollections();
  expect(await db.releases.countDocuments()).toBe(1);

  const storedVenues = await db.restaurants.find({ revision: first.revision }).toArray();
  const storedDishes = await db.dishes.find({ revision: first.revision }).toArray();
  expect(new Set(storedVenues.map((restaurant) => restaurant.id))).toEqual(
    new Set(venues.map((restaurant) => restaurant.id))
  );
  expect(
    new Map(storedDishes.map((dish) => [dish.id, [dish.restaurant_id, dish.price_paise]]))
  ).toEqual(new Map(dishes.map((dish) => [dish.id, [dish.restaurant_id, dish.price * 100]])));

  await activateCatalogue(first.revision, 0);
  const tokenResponse = await mintToken();
  expect(tokenResponse.status).toBe(200);
  const { token } = await tokenResponse.json();
  const fetchMenu = () =>
    fetch(`${baseUrl}/api/restaurants/${encodeURIComponent(venue.id)}/menu`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  const firstMenu = await (await fetchMenu()).json();
  expect(new Set(firstMenu.items.map((dish) => dish.id))).toEqual(
    new Set(orderable.map((dish) => dish.id))
  );

  const csvManifest = {
    ...manifest,
    restaurants: {
      ...manifest.restaurants,
      format: "csv",
      member: manifest.restaurants.member.replace(/\.json$/, ".csv"),
    },
    dishes: {
      ...manifest.dishes,
      format: "csv",
      member: manifest.dishes.member.replace(/\.json$/, ".csv"),
    },
  };

  const second = await stageCatalogue(archive, csvManifest);
  expect(second.revision).not.toBe(first.revision);
  expect(
    new Map(
      (await db.dishes.find({ revision: second.revision }).toArray()).map((dish) => [
        dish.id,
        [dish.restaurant_id, dish.price_paise],
      ])
    )
  ).toEqual(new Map(dishes.map((dish) => [dish.id, [dish.restaurant_id, dish.price * 100]])));

  await expect(
    activateCatalogue(second.revision, 1, async () => {
      expect(await (await fetchMenu()).json()).toEqual(firstMenu);
      throw new Error("Interrupted activation");
    })
  ).rejects.toThrow("Interrupted activation");

  expect((await activeCatalogue())?.revision).toBe(first.revision);
  expect(await (await fetchMenu()).json()).toEqual(firstMenu);

  await activateCatalogue(second.revision, 1);
  await expect(activateCatalogue(first.revision, 1)).rejects.toThrow("conflict");
  await activateCatalogue(first.revision, 2);
  expect((await (await fetchMenu()).json()).revision).toBe(first.revision);

  await expect(
    stageCatalogue(archive, { ...manifest, archive_sha256: "0".repeat(64) })
  ).rejects.toThrow("checksum");

  const remappedVenue = { ...venue, id: `venue/${venue.id}` };
  const original = orderable[0];
  const { price, prep_minutes: prepMinutes, ...rest } = original;
  const remappedDish = {
    ...rest,
    id: `dish/${original.id}`,
    restaurant_id: remappedVenue.id,
    cook_seconds: prepMinutes * 60,
    amount_paise: price * 100,
  };
  const transformedManifest = {
    ...manifest,
    expected_counts: undefined,
    price_unit: "paise",
    prep_unit: "seconds",
    dishes: {
      ...manifest.dishes,
      fields: {
        ...manifest.dishes.fields,
        price: "amount_paise",
        prep_minutes: "cook_seconds",
      },
    },
  };

  const loadNormalized = (rows, source = transformedManifest) =>
    normalizeTables(
      JSON.stringify([Object.fromEntries(Object.entries(remappedVenue).reverse())]),
      JSON.stringify(rows.map((row) => Object.fromEntries(Object.entries(row).reverse()))),
      manifestSchema.parse(source)
    );

  expect(loadNormalized([remappedDish]).dishes[0]).toMatchObject({
    id: remappedDish.id,
    restaurant_id: remappedVenue.id,
    prep_minutes: prepMinutes,
    price_paise: price * 100,
  });
  expect(() =>
    loadNormalized([remappedDish], { ...transformedManifest, price_unit: undefined })
  ).toThrow();
  expect(() => loadNormalized([{ ...remappedDish, restaurant_id: "missing" }])).toThrow("Orphan");
  expect(() =>
    loadNormalized([remappedDish, { ...remappedDish, amount_paise: remappedDish.amount_paise + 1 }])
  ).toThrow("Duplicate");
  expect(
    loadNormalized([{ ...remappedDish, allergens: undefined }]).dishes[0].allergens
  ).toBeNull();
  expect(loadNormalized([{ ...remappedDish, allergens: [] }]).dishes[0].allergens).toEqual([]);
}
