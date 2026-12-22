import mongoose from "mongoose";

/**
 * Execute a callback inside a MongoDB snapshot transaction with majority write concern.
 * @template T
 * @param {(session: import("mongoose").ClientSession) => Promise<T>} run
 * @returns {Promise<T>}
 */
export async function transaction(run) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => run(session), {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
      readPreference: "primary",
    });
  } finally {
    await session.endSession();
  }
}

/**
 * Verify that the connected MongoDB deployment supports multi-document transactions.
 * @returns {Promise<void>}
 */
export async function requireTransactions() {
  await transaction(async (session) => {
    await mongoose.connection.db.collection("catalogue_heads").findOne({}, { session });
  });
}
