import mongoose from "mongoose";
import { loadSettings } from "../src/config/index.js";
import { connectDatabase } from "../src/db/connect.js";
import { createQdrantClient, syncCatalogueToQdrant } from "../src/services/search/index.js";
import { createHttpEmbedder } from "../src/services/search/retrieve.js";

try {
  const settings = loadSettings();
  const qdrantClient = createQdrantClient(settings);
  if (!qdrantClient) {
    throw new Error("QDRANT_URL and QDRANT_COLLECTION_NAME must be set in server/.env");
  }
  if (!settings.AI_SERVICE_URL) {
    throw new Error("AI_SERVICE_URL must be set in server/.env");
  }

  await connectDatabase(settings.MONGODB_URI, settings.MONGODB_DB, settings.operations.database);

  const aiEmbedFn = createHttpEmbedder(settings.AI_SERVICE_URL, 60_000);
  const result = await syncCatalogueToQdrant({ settings, qdrantClient, aiEmbedFn });
  console.log("Qdrant sync complete:", result);
} catch (error) {
  console.error("Qdrant sync failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
