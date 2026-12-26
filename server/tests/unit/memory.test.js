import { expect, test } from "vitest";
import { memoryIntent, recall } from "../../src/chat/memory.js";

const dosa = { dishId: "D1", name: "Masala Dosa (Large)", quantity: 2 };
const cafe = new Map([["R1", "Tiffin Hub 10"]]);
const orders = [
  { restaurantId: "R1", items: [{ name: "Idli" }] },
  { restaurantId: "R1", items: [dosa, { name: "Coffee" }] },
  { restaurantId: "R1", items: [{ name: "Plain Dosa" }] },
];

test.each([
  "order the last dosa i ordered again",
  "Reorder my last dosa",
  "Order the same dosa from last time",
  "Please add the dosa I had from Tiffin Hub 10 to my cart",
  "Order dosa again",
])("repeats only the latest matching line for %s", (query) => {
  expect(recall(memoryIntent(query), orders, cafe)).toEqual({
    item: dosa,
    restaurantId: "R1",
    restaurant: "Tiffin Hub 10",
  });
});

test("reorder requests never guess between variants or substitute a different restaurant", () => {
  const intent = memoryIntent("order the last dosa i ordered again");
  const mixed = [{ restaurantId: "R1", items: [dosa, { name: "Plain Dosa" }] }];
  expect(recall(intent, mixed, cafe)).toContain("Which one");
  expect(recall({ ...intent, restaurant: "elsewhere" }, orders, cafe)).toContain("unchanged");
  expect(memoryIntent("Order a masala dosa")).toBeNull();
  expect(memoryIntent("Don't reorder my last dosa")).toBeNull();
  expect(memoryIntent("What did I order last time?").kind).toBe("last");
});

test("cart questions use saved state and leave edits to the cart handler", () => {
  for (const query of ["What’s in my cart?", "Is my cart already available?", "Show my cart"]) {
    expect(memoryIntent(query)?.kind).toBe("cart");
  }
  expect(memoryIntent("clear my cart")).toBeNull();
  expect(memoryIntent("track my last order")).toBeNull();
});

test("usual is based on repeated orders at the requested restaurant, not quantity", () => {
  const names = new Map([
    ["R1", "Meghana's Foods"],
    ["R2", "Cafe"],
  ]);
  const order = (restaurantId, name, quantity = 1) => ({
    restaurantId,
    items: [{ dishId: name, name, quantity }],
  });
  const orders = [
    order("R2", "Tea"),
    order("R1", "Rice", 4),
    order("R1", "Dosa"),
    order("R1", "Dosa"),
  ];
  const intent = memoryIntent("What do I usually order from Meghana’s?");
  expect(recall(intent, orders, names)).toContain("Dosa from Meghana's Foods");
  expect(recall(intent, orders.slice(0, 2), names)).toContain("4 × Rice");
  expect(recall(memoryIntent("My usual from elsewhere?"), orders, names)).toContain(
    "couldn’t find"
  );
});
