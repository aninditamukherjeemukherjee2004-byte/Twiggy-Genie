import { catalogueCollections } from "../../db/indexes.js";
import { activeCatalogue } from "../catalogue/publish.js";

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function unresolvedLocationError(message = "Location could not be resolved for city") {
  return Object.assign(new Error(message), {
    status: 422,
    code: "LOCATION_UNRESOLVED",
    recoveryAction: "Supply a supported source city or verified coordinates.",
  });
}

/**
 * Resolve median valid restaurant coordinates for a city from the active catalogue release.
 * @param {string} cityInput
 * @returns {Promise<{ line: string, city: string, lat: number, lng: number, locationQuality: "estimated" }>}
 */
export async function resolveCityCenter(cityInput) {
  const head = await activeCatalogue();
  if (!head) {
    throw unresolvedLocationError("No active catalogue available to resolve city coordinates");
  }

  const normalized = cityInput.trim().toLowerCase();
  const restaurants = await catalogueCollections()
    .restaurants.find(
      {
        revision: head.revision,
        lat: { $gte: -90, $lte: 90 },
        lng: { $gte: -180, $lte: 180 },
      },
      { projection: { city: 1, lat: 1, lng: 1 } }
    )
    .toArray();

  const matching = restaurants.filter(
    (row) =>
      typeof row.city === "string" &&
      row.city.trim().toLowerCase() === normalized &&
      Number.isFinite(row.lat) &&
      Number.isFinite(row.lng)
  );

  if (!matching.length) {
    throw unresolvedLocationError(`Unsupported or unavailable city: ${cityInput.trim()}`);
  }

  return {
    line: "City centre",
    city: matching[0].city.trim(),
    lat: median(matching.map((row) => row.lat)),
    lng: median(matching.map((row) => row.lng)),
    locationQuality: "estimated",
  };
}

/**
 * Resolve a user's delivery address from verified coordinates or active-catalogue city fallback.
 * @param {{ city: string, address?: string, location_reference?: string, lat?: number, lng?: number }} input
 * @returns {Promise<{ line: string, city: string, lat: number, lng: number, locationQuality: "verified" | "estimated", locationReference?: string }>}
 */
export async function resolveUserAddress(input) {
  if (input.lat !== undefined && input.lng !== undefined) {
    const center = await resolveCityCenter(input.city);
    return {
      line: input.address ?? center.line,
      city: center.city,
      lat: input.lat,
      lng: input.lng,
      locationQuality: "verified",
      ...(input.location_reference ? { locationReference: input.location_reference } : {}),
    };
  }

  const center = await resolveCityCenter(input.city);
  return {
    ...center,
    ...(input.address ? { line: input.address } : {}),
    ...(input.location_reference ? { locationReference: input.location_reference } : {}),
  };
}
