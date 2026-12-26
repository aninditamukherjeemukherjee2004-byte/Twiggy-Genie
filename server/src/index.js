import mongoose from "mongoose";
import { createApp } from "./app.js";
import { loadSettings } from "./config/index.js";
import { connectDatabase } from "./db/connect.js";
import { startOrderWorker } from "./services/workers/orders.js";

const settings = loadSettings();
if (process.env.TWIGGY_OFFLINE === "1") {
  delete settings.AI_SERVICE_URL;
  delete settings.QDRANT_URL;
  console.log("Offline demo: local interpretation and catalogue search only.");
}

try {
  await connectDatabase(settings.MONGODB_URI, settings.MONGODB_DB, settings.operations.database);

  const worker = startOrderWorker();
  const server = createApp(settings).listen(settings.PORT, () => {
    console.log("Listening on port", settings.PORT);
  });

  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => {
      worker.stop();
      server.close(() => void mongoose.disconnect());
    });
  }
} catch {
  console.error("Database startup failed. Check Atlas access, credentials and index permissions.");
  await mongoose.disconnect();
  process.exitCode = 1;
}
