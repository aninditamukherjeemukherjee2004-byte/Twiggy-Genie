import { createHash } from "node:crypto";
import { catalogueCollections } from "../../db/indexes.js";
import { transaction } from "../../db/transactions.js";
import { readCatalogue } from "./adapter.js";
import { manifestSchema } from "./validate.js";

const ACTIVE_HEAD_ID = "active";

/**
 * Fetch the currently active catalogue head record.
 * @returns {Promise<object | null>}
 */
export function activeCatalogue() {
  return catalogueCollections().heads.findOne(
    { _id: ACTIVE_HEAD_ID },
    { readConcern: { level: "majority" } }
  );
}

/**
 * Stage an immutable catalogue release from a local archive and manifest.
 * @param {string} path
 * @param {unknown} input
 * @returns {Promise<{ revision: string, restaurants: number, dishes: number }>}
 */
export async function stageCatalogue(path, input) {
  const manifest = manifestSchema.parse(input);
  const rows = await readCatalogue(path, manifest);
  const { source } = manifest;
  const revision = createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
  const counts = { restaurants: rows.restaurants.length, dishes: rows.dishes.length };
  const db = catalogueCollections();

  try {
    await transaction(async (session) => {
      if (await db.releases.findOne({ revision }, { session })) {
        return;
      }

      await db.releases.insertOne(
        { revision, source, ...counts, createdAt: new Date() },
        { session }
      );
      await db.restaurants.insertMany(
        rows.restaurants.map((row) => ({ ...row, revision, source })),
        { session }
      );
      await db.dishes.insertMany(
        rows.dishes.map((row) => ({ ...row, revision, source })),
        { session }
      );
    });
  } catch (error) {
    // A concurrent import may have committed this complete immutable release first.
    const isDuplicateRelease =
      error instanceof Error &&
      "code" in error &&
      error.code === 11000 &&
      (await db.releases.findOne({ revision }, { readConcern: { level: "majority" } }));

    if (!isDuplicateRelease) {
      throw error;
    }
  }

  return { revision, ...counts };
}

/**
 * Atomically switch the active catalogue head to a staged revision.
 * @param {string} revision
 * @param {number} expectedGeneration
 * @param {() => Promise<void>} [beforeCommit]
 * @returns {Promise<void>}
 */
export async function activateCatalogue(revision, expectedGeneration, beforeCommit) {
  const { heads, releases } = catalogueCollections();

  await transaction(async (session) => {
    if (!(await releases.findOne({ revision }, { session }))) {
      throw new Error("Unknown release");
    }

    const head = await heads.findOne({ _id: ACTIVE_HEAD_ID }, { session });
    if (head?.revision === revision) {
      return;
    }

    if ((head?.generation ?? 0) !== expectedGeneration) {
      throw new Error("Catalogue activation conflict");
    }

    if (head) {
      const result = await heads.updateOne(
        { _id: ACTIVE_HEAD_ID, generation: expectedGeneration },
        { $set: { revision }, $inc: { generation: 1 } },
        { session }
      );
      if (!result.modifiedCount) {
        throw new Error("Catalogue activation conflict");
      }
    } else {
      await heads.insertOne({ _id: ACTIVE_HEAD_ID, revision, generation: 1 }, { session });
    }

    await beforeCommit?.();
  });
}
