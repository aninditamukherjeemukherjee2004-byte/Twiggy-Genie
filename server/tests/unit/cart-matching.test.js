import { expect, test } from "vitest";
import {
  computeNextQuantity,
  matchCartItems,
  parseCartOrdinalIndex,
} from "../../src/chat/controller.js";

const items = [
  { dish_id: "D0933", name: "Millet Khichdi (Combo)", quantity: 1 },
  { dish_id: "D0005", name: "Idli Sambar (Regular)", quantity: 2 },
];

test("matchCartItems resolves dish ID, base name, substring, and token matches", () => {
  expect(matchCartItems(items, "D0933").map((i) => i.dish_id)).toEqual(["D0933"]);
  expect(matchCartItems(items, "millet khichdi").map((i) => i.dish_id)).toEqual(["D0933"]);
  expect(matchCartItems(items, "idli").map((i) => i.dish_id)).toEqual(["D0005"]);
  expect(matchCartItems(items, "khichdi millet").map((i) => i.dish_id)).toEqual(["D0933"]);
});

test("matchCartItems resolves previous/last/empty references using lastCartItemId or last inserted item", () => {
  expect(matchCartItems(items, "previous order", "D0933").map((i) => i.dish_id)).toEqual(["D0933"]);
  expect(matchCartItems(items, "the last item", "D0933").map((i) => i.dish_id)).toEqual(["D0933"]);
  expect(matchCartItems(items, "it", "D0005").map((i) => i.dish_id)).toEqual(["D0005"]);
  expect(matchCartItems(items, "", "D0933").map((i) => i.dish_id)).toEqual(["D0933"]);
  expect(matchCartItems(items, "previous order", null).map((i) => i.dish_id)).toEqual(["D0005"]);
  expect(matchCartItems([items[0]], "that", null).map((i) => i.dish_id)).toEqual(["D0933"]);
  expect(matchCartItems([], "previous order", null)).toEqual([]);
});

test("matchCartItems resolves ordinal references and detects out-of-range ordinals", () => {
  expect(parseCartOrdinalIndex("first dish")).toBe(0);
  expect(parseCartOrdinalIndex("second main dish")).toBe(1);
  expect(parseCartOrdinalIndex("3rd item")).toBe(2);
  expect(parseCartOrdinalIndex("millet khichdi")).toBeNull();

  expect(matchCartItems(items, "first dish").map((i) => i.dish_id)).toEqual(["D0933"]);
  expect(matchCartItems(items, "second main dish").map((i) => i.dish_id)).toEqual(["D0005"]);
  expect(matchCartItems(items, "third dish")).toEqual([]);
  expect(matchCartItems([items[0]], "second main dish")).toEqual([]);
});

test("computeNextQuantity handles increment, decrement, and set for any quantity", () => {
  expect(computeNextQuantity(1, "increment", 4)).toBe(5);
  expect(computeNextQuantity(2, "increment", 1)).toBe(3);
  expect(computeNextQuantity(2, "increment", undefined)).toBe(3);
  expect(computeNextQuantity(5, "decrement", 2)).toBe(3);
  expect(computeNextQuantity(2, "decrement", 2)).toBe(0);
  expect(computeNextQuantity(1, "set", 4)).toBe(4);
  expect(computeNextQuantity(3, undefined, 2)).toBe(2);
});
