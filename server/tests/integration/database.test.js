import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { expect, test } from "vitest";
import { createApp } from "../../src/app.js";
import { loadPolicy } from "../../src/config/index.js";
import { connectDatabase } from "../../src/db/connect.js";
import { Cart, Order, User } from "../../src/models/index.js";
import { activeCatalogue } from "../../src/services/catalogue/publish.js";
import { checkCatalogue } from "./helpers/catalogue.js";
import { checkCommerce } from "./helpers/commerce.js";
import { checkFailover } from "./helpers/failover.js";
import { checkGenie } from "./helpers/genie.js";
import { checkIdentity } from "./helpers/identity.js";
import { checkMcp } from "./helpers/mcp.js";
import { checkRetrieval } from "./helpers/retrieval.js";
import { checkSearch } from "./helpers/search.js";

const settings = {
  JWT_SECRET: randomBytes(48).toString("hex"),
  ...loadPolicy(fileURLToPath(new URL("../../../config/operations.example.json", import.meta.url))),
  CLIENT_ORIGIN: "http://localhost:5173",
};

test("isolated MongoDB seed, indexes and HTTP readiness", async () => {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close((err) => (err ? reject(err) : resolve())));

  const dir = await mkdtemp(join(tmpdir(), "twiggy-"));
  const child = spawn(
    process.env.MONGOD_PATH || "mongod",
    [
      "--dbpath",
      dir,
      "--bind_ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--replSet",
      "test",
      "--logpath",
      join(dir, "test.log"),
    ],
    { windowsHide: true }
  );

  const closed = once(child, "close").catch(() => undefined);
  const server = createApp(settings).listen(0, "127.0.0.1");

  try {
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Server failed to bind to an ephemeral port");
    }

    const checkHealth = () => fetch(`http://127.0.0.1:${addr.port}/health`);
    expect((await checkHealth()).status).toBe(503);

    const uri = `mongodb://127.0.0.1:${port}`;
    const probe = new mongoose.mongo.MongoClient(`${uri}/?directConnection=true`, {
      serverSelectionTimeoutMS: 10000,
    });

    try {
      const admin = probe.db("admin");
      const info = await admin.command({ serverStatus: 1 });
      expect(Number(info.pid)).toBe(child.pid);
      await admin.command({
        replSetInitiate: { _id: "test", members: [{ _id: 0, host: `127.0.0.1:${port}` }] },
      });
    } finally {
      await probe.close();
    }

    await connectDatabase(uri, "twiggy_test", settings.operations.database);
    expect(await activeCatalogue()).toBeNull();
    expect((await checkHealth()).status).toBe(503);

    const baseUrl = `http://127.0.0.1:${addr.port}`;
    await checkCatalogue(baseUrl);
    expect((await checkHealth()).status).toBe(200);
    await checkIdentity(baseUrl, settings);
    await checkSearch(baseUrl);
    await checkCommerce(baseUrl);
    await checkMcp(baseUrl);
    await checkRetrieval(baseUrl, settings);
    await checkGenie(baseUrl);
    await checkFailover(baseUrl);

    const profile = {
      evaluation: true,
      diet: "veg",
      budgetPaise: 30000,
      address: { line: "Test", city: "Pune", lat: 18, lng: 73 },
    };
    const users = await User.create([profile, profile]);
    const userId = users[0]._id;

    await Cart.create({ userId });
    await expect(Cart.create({ userId })).rejects.toMatchObject({ code: 11000 });
    expect(
      (await Order.collection.indexes()).some((index) => index.unique && index.key.confirmationId)
    ).toBe(true);
  } finally {
    server.close();
    await mongoose.disconnect();
    child.kill();
    await closed;
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}, 45000);
