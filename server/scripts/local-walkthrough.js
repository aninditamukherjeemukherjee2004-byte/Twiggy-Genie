import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";

const base = new URL(process.argv[2] ?? "http://127.0.0.1:3000");
assert(["localhost", "127.0.0.1"].includes(base.hostname));
let cookie = "";
async function api(path, body) {
  const res = await fetch(new URL("/api/" + path, base), {
    headers: {
      "Content-Type": "application/json",
      Origin: process.env.CLIENT_ORIGIN ?? "http://localhost:5173",
      Cookie: cookie,
    },
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
  });
  cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
  assert(res.ok, path + " HTTP " + res.status);
  if (path !== "chat/stream") return res.status === 204 ? null : res.json();
  const events = (await res.text())
    .split("\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)));
  assert.equal(events.at(-1).event_type, "done");
  const error = events.find((e) => e.event_type === "error");
  assert(!error, error?.payload.code);
  return events;
}
const credentials = { email: randomUUID() + "@example.test", password: randomUUID() };
await api("auth/signup", {
  ...credentials,
  city: "Bengaluru",
  address: "Test Street 1",
  diet: "veg",
  allergens: [],
  budget: 1800,
});
await api("auth/logout", {});
await api("auth/login", credentials);
let version = 0,
  conversation;
async function turn(message, approval) {
  const events = await api("chat/stream", {
    turn_id: randomUUID(),
    conversation_id: conversation,
    expected_turn_version: version,
    message,
    decision: approval
      ? {
          event_id: randomUUID(),
          choice: "accept",
          pending_action_id: approval.pending_action_id,
          expected_turn_version: version,
        }
      : undefined,
  });
  conversation = events[0].conversation_id;
  version = events.at(-1).payload.turn_version;
  return events.map((e) => e.payload);
}
const menu = (await turn("menu R001")).find((e) => e.kind === "menu").result;
const item = menu.dishes.find((d) => d.spice >= 3 && d.price <= 900);
await turn("add " + item.dish_id);
await turn("make it two");
assert.equal((await api("cart")).items[0].quantity, 2);
const options = await turn("swap " + item.dish_id + " for something less spicy");
const choice = options.find((e) => e.text)?.text.match(/\((D\d+), spice/);
if (choice) {
  await turn(item.dish_id);
  assert.equal((await api("cart")).items[0].dish_id,item.dish_id);
  await turn(choice[1]);
}
const cart = await api("cart");
assert.equal(cart.items[0].quantity, 2);
assert(menu.dishes.find((d) => d.dish_id === cart.items[0].dish_id).spice < item.spice);
console.log("Signup, login, menu, quantity and milder swap passed");
const approval = (await turn("preview")).find((e) => e.kind === "approval");
assert(approval?.preview);
assert.equal((await api("orders")).orders.length, 0);
const order = (await turn(undefined, approval)).find((e) => e.kind === "order").order;
assert.equal(order.total, cart.total);
const seen = new Set([order.status]);
const deadline = Date.now() + 180000;
while (!seen.has("DELIVERED") && Date.now() < deadline) {
  await pause(500);
  const current = await api("orders/" + order.order_id);
  seen.add(current.status);
}
console.log([...seen].join(" -> "));
assert.deepEqual([...seen], ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
