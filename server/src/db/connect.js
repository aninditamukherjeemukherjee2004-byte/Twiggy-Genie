import mongoose from "mongoose";
import { Cart, Confirmation, Order, User } from "../models/index.js";
import { createCatalogueIndexes } from "./indexes.js";
import { requireTransactions } from "./transactions.js";

/**
 * Connect to MongoDB, verify replica-set transactions, and ensure all indexes exist.
 * @param {string} uri
 * @param {string} dbName
 * @param {{ selection_timeout_ms: number, pool_size: number }} database
 * @returns {Promise<void>}
 */
export async function connectDatabase(uri, dbName, database) {
  await mongoose.connect(uri, {
    dbName,
    serverSelectionTimeoutMS: database.selection_timeout_ms,
    autoIndex: false,
    bufferCommands: false,
    maxPoolSize: database.pool_size,
  });

  await requireTransactions();
  await createCatalogueIndexes();

  for (const model of [User, Cart, Confirmation, Order]) {
    await model.init();
    await model.createIndexes();
  }
}

/**
 * Ping MongoDB to verify active connection readiness.
 * @param {number} timeoutMS
 * @returns {Promise<boolean>}
 */
export async function databaseReady(timeoutMS) {
  const { db, readyState } = mongoose.connection;
  if (!db || readyState !== 1) {
    return false;
  }

  try {
    const result = await db.command({ ping: 1 }, { timeoutMS });
    return result.ok === 1;
  } catch {
    return false;
  }
}
