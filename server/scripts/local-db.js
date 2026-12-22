import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import mongoose from "mongoose";

const WINDOWS_MONGOD_PATH = "C:/Program Files/MongoDB/Server/8.0/bin/mongod.exe";
mkdirSync(".mongo", { recursive: true });

const mongodBin =
  process.env.MONGOD_PATH || (existsSync(WINDOWS_MONGOD_PATH) ? WINDOWS_MONGOD_PATH : "mongod");

const child = spawn(
  mongodBin,
  [
    "--dbpath",
    ".mongo",
    "--bind_ip",
    "127.0.0.1",
    "--port",
    "27017",
    "--replSet",
    "rs0",
    "--logpath",
    ".mongo/server.log",
    "--logappend",
  ],
  { windowsHide: true }
);

child.on("error", () => {
  console.error("Set MONGOD_PATH to mongod.");
  process.exit(1);
});

child.on("exit", (code) => process.exit(code ?? 1));

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

const client = new mongoose.mongo.MongoClient("mongodb://127.0.0.1:27017/?directConnection=true", {
  serverSelectionTimeoutMS: 12000,
});

try {
  const admin = client.db("admin");
  const status = await admin.command({ serverStatus: 1 });
  if (Number(status.pid) !== child.pid) {
    throw new Error("Unexpected mongod PID");
  }

  const hello = await admin.command({ hello: 1 });
  if (!hello.setName && hello.isreplicaset) {
    await admin.command({
      replSetInitiate: { _id: "rs0", members: [{ _id: 0, host: "localhost:27017" }] },
    });
  }

  for (let i = 0; i < 60; i++) {
    const info = await admin.command({ hello: 1 });
    if (info.setName === "rs0" && info.isWritablePrimary) {
      break;
    }
    if (i === 59) {
      throw new Error("Timed out waiting for rs0 primary");
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  console.log("Local rs0 ready. Keep this terminal open.");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error("Local MongoDB failed. Check .mongo/server.log and port 27017.");
  child.kill();
} finally {
  await client.close();
}
