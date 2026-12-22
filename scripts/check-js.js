import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const roots = ["client", "server", "scripts", "tests"];
const ignored = new Set(["node_modules", "dist", "data", "coverage", ".mongo"]);

function* collectSources(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filename = join(directory, entry.name);
    if (entry.isDirectory() && !ignored.has(entry.name)) {
      yield* collectSources(filename);
    }
    if (entry.isFile() && /\.(?:js|mjs|cjs)$/.test(entry.name)) {
      yield filename;
    }
  }
}

for (const root of roots) {
  for (const filename of collectSources(root)) {
    const result = spawnSync(process.execPath, ["--check", filename], { stdio: "inherit" });
    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      process.exit(result.status ?? 1);
    }
  }
}
