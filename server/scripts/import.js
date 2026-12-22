import mongoose from "mongoose";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { loadSettings } from "../src/config/index.js";
import { connectDatabase } from "../src/db/connect.js";
import {
  activeCatalogue,
  activateCatalogue,
  stageCatalogue,
} from "../src/services/catalogue/publish.js";

try {
  const [first, second, third, ...extra] = process.argv.slice(2);
  const rollback = first === "--restore";

  if (
    extra.length ||
    !first ||
    !second ||
    (rollback ? !third || !/^\d+$/.test(third) : third && third !== "--activate")
  ) {
    throw new Error(
      "Usage: seed <manifest> <local archive> [--activate] or seed --restore <revision> <expected generation>"
    );
  }

  const settings = loadSettings();
  await connectDatabase(settings.MONGODB_URI, settings.MONGODB_DB, settings.operations.database);

  if (rollback) {
    const generation = Number(third);
    if (!Number.isSafeInteger(generation)) {
      throw new Error("Invalid generation");
    }

    await activateCatalogue(second, generation);
    console.log(await activeCatalogue());
  } else {
    const manifest = parse(await readFile(first, "utf8"), { maxAliasCount: 0 });
    const head = await activeCatalogue();
    const result = await stageCatalogue(second, manifest);

    if (third) {
      await activateCatalogue(result.revision, head?.generation ?? 0);
    }

    console.log({ ...result, activated: Boolean(third), active: await activeCatalogue() });
  }
} catch (error) {
  if (error instanceof Error && error.name === "Error" && !("code" in error)) {
    console.error(error.message);
  } else {
    console.error("Catalogue import failed. Check database access and source archive.");
  }
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
