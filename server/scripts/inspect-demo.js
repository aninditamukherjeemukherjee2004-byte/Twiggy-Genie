// Run against the local simulator only. Inspector CLI receives short-lived evaluation credentials.
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";

const base = new URL(process.argv[2] ?? "http://127.0.0.1:3000");
assert(["localhost", "127.0.0.1"].includes(base.hostname));
const launcher =
  process.env.INSPECTOR_CLI ??
  "node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js";
const mint = async () => {
  const res = await fetch(new URL("/api/eval/token", base), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ city: "Bengaluru", diet: "veg", budget: 1500, allergens: [] }),
  });
  assert(res.ok);
  return (await res.json()).token;
};
const [owner, other] = await Promise.all([mint(), mint()]);
function inspect(token, name, args = {}) {
  const flags = [
    "--cli",
    new URL("/mcp", base).href,
    "--transport",
    "http",
    "--header",
    "Authorization: Bearer " + token,
    "--method",
    name ? "tools/call" : "tools/list",
  ];
  if (name) flags.push("--tool-name", name, "--tool-args-json", JSON.stringify(args));
  const { stdout: output, status } = spawnSync(process.execPath, [launcher, ...flags], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 30000,
  });
  assert(output, "Inspector failed on " + (name ?? "discovery") + " (check INSPECTOR_CLI and server).");
  const result = JSON.parse(output);
  assert(status === 0 || result.isError, "Unexpected Inspector exit");
  console.log(name ?? "tools/list", result.isError ? "rejected" : "ok");
  return result.structuredContent ?? result;
}
const list = inspect(owner);
const tools = list.tools ?? list;
assert(tools.length > 0 && tools.every((tool) => tool.outputSchema?.properties));
console.log(tools.length, "typed tools");
const dish = inspect(owner, "search_restaurants", { limit: 1 }).restaurants[0].dishes[0];
inspect(owner, "add_to_cart", { dish_id: dish.dish_id });
assert.equal(inspect(other, "view_cart").items.length, 0);
const { confirmation_id } = inspect(owner, "preview_order");
assert(confirmation_id);
assert.equal(inspect(other, "place_order", { confirmation_id }).code, "CONFIRMATION_NOT_FOUND");
const order = inspect(owner, "place_order", { confirmation_id });
assert(order.order_id);
assert.equal(inspect(owner, "track_order", { order_id: order.order_id }).order_id, order.order_id);
console.log("Verified isolated carts, foreign rejection and owner placement.");
