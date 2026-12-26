import { expect } from "vitest";
import { catalogueCollections } from "../../../src/db/indexes.js";
import { activeCatalogue } from "../../../src/services/catalogue/publish.js";

function parseSseEvents(raw) {
  return raw
    .split("\n\n")
    .filter((chunk) => chunk.includes("data: "))
    .map((chunk) => {
      const dataLine = chunk.split("\n").find((line) => line.startsWith("data: "));
      return JSON.parse(dataLine.slice(6));
    });
}

/**
 * Run end-to-end Genie SSE streaming, tool execution, approval-gate,
 * high-value second confirmation, and turn replay tests.
 * @param {string} baseUrl
 */
export async function checkGenie(baseUrl) {
  const api = `${baseUrl}/api/`;
  const head = await activeCatalogue();
  const vegDish = await catalogueCollections().dishes.findOne({
    revision: head.revision,
    veg_type: "veg",
    name: /\bdosa\b/i,
    restaurant_id: { $in: await catalogueCollections().restaurants.distinct("id", {
      revision: head.revision, city: "Bengaluru", is_open: true,
    }) },
  });
  expect(vegDish).toBeTruthy();

  const tokenRes = await fetch(`${api}eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      city: "Bengaluru",
      allergens: [],
      budget: 5000,
    }),
  });
  expect(tokenRes.status).toBe(200);
  const { token } = await tokenRes.json();

  async function streamTurn(body, expectedStatus = 200) {
    const res = await fetch(`${api}chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(expectedStatus);
    if (expectedStatus !== 200) {
      return res.json();
    }
    return parseSseEvents(await res.text());
  }

  const closed = await catalogueCollections().restaurants.findOne({
    revision: head.revision, city: "Bengaluru", is_open: false,
  });
  for (const message of [`order dosa from ${closed.name}`, `menu ${closed.id}`, `Is ${closed.name} open?`]) {
    const events = await streamTurn({ turn_id: "closed", expected_turn_version: 0, message });
    expect(events.find(e => e.event_type === "message")?.payload.text).toContain(`${closed.name} is closed`);
    expect(events.some(e => e.payload.kind === "cart" || e.payload.kind === "search")).toBe(false);
  }

  const rasmalaiUser = await fetch(`${api}eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ diet: "veg", city: "Bengaluru", allergens: [], budget: 5000 }),
  });
  const rasmalaiToken = (await rasmalaiUser.json()).token;
  async function rasmalaiTurn(message) {
    const response = await fetch(`${api}chat/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${rasmalaiToken}` },
      body: JSON.stringify({ turn_id: "rasmalai", expected_turn_version: 0, message }),
    });
    expect(response.status).toBe(200);
    return parseSseEvents(await response.text());
  }
  const ambiguous = await rasmalaiTurn("add spice kitchen 79 's rasmalai of 186 to the cart");
  const options = ambiguous.find((event) => event.payload.kind === "menu");
  expect(options.payload.result.dishes.map((dish) => dish.dish_id)).toEqual(["D1951", "D1965"]);
  expect(ambiguous.some((event) => event.payload.kind === "cart")).toBe(false);
  const specific = await rasmalaiTurn(
    "add Spice Kitchen 79’s Rasmalai (Combo) of ₹186 to the cart"
  );
  const updated = specific.find((event) => event.payload.kind === "cart");
  expect(updated.payload.cart.items).toMatchObject([{ dish_id: "D1965", quantity: 1 }]);
  expect(updated.payload.cart.total).toBe(186);
  const saved = await rasmalaiTurn("What’s in my cart?");
  expect(saved.find(e => e.payload.kind === "cart")?.payload.cart.items).toEqual(updated.payload.cart.items);

  // A vague edit must ask one question without creating an item.
  const emptyEdit = await streamTurn({
    turn_id: "empty-edit",
    expected_turn_version: 0,
    message: "make it two",
  });
  expect(emptyEdit.find((e) => e.event_type === "message").payload.text.match(/\?/g)).toHaveLength(
    1
  );
  expect(emptyEdit.some((e) => e.payload.kind === "cart")).toBe(false);

  // 1. Search turn via Genie SSE -> creates conversation & runs search_restaurants via MCP
  const searchEvents = await streamTurn({
    turn_id: "genie-t1",
    expected_turn_version: 0,
    message: vegDish.name.split(" ")[0],
  });
  const receipt1 = searchEvents.find((e) => e.event_type === "turn_receipt");
  expect(receipt1).toBeTruthy();
  const conversationId = receipt1.conversation_id;
  expect(
    searchEvents.some(
      (e) => e.event_type === "tool_summary" && e.payload.tool === "search_restaurants"
    )
  ).toBe(true);

  // 2. Add high-value quantity via Genie SSE
  const qty = Math.min(Math.floor(200_100 / vegDish.price_paise) + 1, 100);
  const addEvents = await streamTurn({
    conversation_id: conversationId,
    turn_id: "genie-t2",
    expected_turn_version: 1,
    message: `add ${vegDish.id} x${qty}`,
  });
  expect(
    addEvents.some(
      (e) => e.event_type === "tool_summary" && e.payload.tool === "add_to_cart" && e.payload.ok
    )
  ).toBe(true);

  // 3. Preview turn -> emits decision_request
  const previewEvents = await streamTurn({
    conversation_id: conversationId,
    turn_id: "genie-t3",
    expected_turn_version: 2,
    message: "preview",
  });
  const decisionReq = previewEvents.find((e) => e.event_type === "decision_request");
  expect(decisionReq).toBeTruthy();
  expect(decisionReq.payload.kind).toBe("approval");

  // 4. Plain text "yes" cannot approve or place an order (must use explicit decision)
  const textYesEvents = await streamTurn({
    conversation_id: conversationId,
    turn_id: "genie-t4",
    expected_turn_version: 3,
    message: "yes",
  });
  expect(textYesEvents.some((e) => e.event_type === "snapshot" && e.payload.kind === "order")).toBe(
    false
  );

  // Re-preview after clarification suspended previous pendingAction
  const preview2Events = await streamTurn({
    conversation_id: conversationId,
    turn_id: "genie-t5",
    expected_turn_version: 4,
    message: "preview",
  });
  const approvalReq = preview2Events.find((e) => e.event_type === "decision_request");
  expect(approvalReq).toBeTruthy();

  // 5. First explicit approval -> triggers HIGH_VALUE_CONFIRMATION_REQUIRED challenge
  const stage1Events = await streamTurn({
    conversation_id: conversationId,
    turn_id: "genie-t6",
    expected_turn_version: 5,
    decision: {
      event_id: "evt-genie-1",
      pending_action_id: approvalReq.payload.pending_action_id,
      expected_turn_version: 5,
      choice: "accept",
    },
  });
  const challengeReq = stage1Events.find((e) => e.event_type === "decision_request");
  expect(challengeReq).toBeTruthy();
  expect(challengeReq.payload.kind).toBe("challenge");

  // 6. Second explicit decision -> places order via MCP (channel: "genie")
  const stage2Events = await streamTurn({
    conversation_id: conversationId,
    turn_id: "genie-t7",
    expected_turn_version: 6,
    decision: {
      event_id: "evt-genie-2",
      pending_action_id: challengeReq.payload.pending_action_id,
      expected_turn_version: 6,
      choice: "accept",
    },
  });
  const orderSnap = stage2Events.find(
    (e) => e.event_type === "snapshot" && e.payload.kind === "order"
  );
  expect(orderSnap).toBeTruthy();
  expect(orderSnap.payload.order.status).toBe("PLACED");
  const remembered = await streamTurn({
    turn_id: "memory", expected_turn_version: 0, message: "What was my last order?",
  });
  expect(remembered.find(e => e.event_type === "message")?.payload.text).toContain(orderSnap.payload.order.items[0].name);
  const otherUser = await rasmalaiTurn("What is my usual?");
  expect(otherUser.find(e => e.event_type === "message")?.payload.text).toContain("couldn’t find");
  const repeatRequest = "order the last dosa i ordered again";
  const missing = await rasmalaiTurn(repeatRequest);
  expect(missing.find(e => e.event_type === "message")?.payload.text).toContain("unchanged");
  expect(missing.some(e => e.payload.tool === "add_to_cart")).toBe(false);
  const repeated = await streamTurn({
    turn_id: "repeat-dosa",
    expected_turn_version: 0,
    message: repeatRequest,
  });
  const cart = repeated.find(e => e.payload.kind === "cart")?.payload.cart;
  expect(cart).toMatchObject({
    restaurant_id: vegDish.restaurant_id,
    items: [{ dish_id: vegDish.id, quantity: qty }],
  });
  expect(repeated.filter(e => e.event_type === "tool_summary").map(e => e.payload.tool))
    .toEqual(["add_to_cart"]);

  // 7. Track latest active order without requiring order UUID
  const trackEvents = await streamTurn({
    conversation_id: conversationId,
    turn_id: "genie-t8",
    expected_turn_version: 7,
    message: "track my order",
  });
  const trackedSnap = trackEvents.find(
    (e) => e.event_type === "snapshot" && e.payload.kind === "order"
  );
  expect(trackedSnap).toBeTruthy();
  expect(trackedSnap.payload.order.order_id).toBe(orderSnap.payload.order.order_id);

  // 8. Turn replay endpoint returns persisted events
  const replayRes = await fetch(`${api}conversations/${conversationId}/turns/genie-t7`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(replayRes.status).toBe(200);
  const replay = await replayRes.json();
  expect(replay.completed).toBe(true);
  expect(replay.events.length).toBeGreaterThan(0);

  // 9. Vague query ("order me something for dinner") always suggests eligible top-rated dishes
  const dinnerUserRes = await fetch(`${api}eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ diet: "jain", city: "Bengaluru", allergens: ["peanut"], budget: 1000 }),
  });
  const dinnerToken = (await dinnerUserRes.json()).token;
  async function dinnerTurn(turnId, expectedVersion, message, convId) {
    const res = await fetch(`${api}chat/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${dinnerToken}` },
      body: JSON.stringify({
        ...(convId ? { conversation_id: convId } : {}),
        turn_id: turnId,
        expected_turn_version: expectedVersion,
        message,
      }),
    });
    expect(res.status).toBe(200);
    return parseSseEvents(await res.text());
  }

  const vagueEvents = await dinnerTurn("vague-dinner-1", 0, "order me something for dinner");
  const vagueSearch = vagueEvents.find((e) => e.event_type === "snapshot" && e.payload.kind === "search");
  expect(vagueSearch).toBeTruthy();
  const vagueDishes = vagueSearch.payload.result.restaurants.flatMap((r) => r.dishes);
  expect(vagueDishes.length).toBeGreaterThan(0);
  expect(vagueDishes.every((d) => d.jain_status === true && !d.listed_allergens?.includes("peanut"))).toBe(true);

  // 10. Non-matching add request ("add one jain-friendly thali under ₹350") still suggests constraint-safe dishes without mutating cart
  const noMatchEvents = await dinnerTurn("jain-thali-1", 0, "add jain-friendly xyzthali under 350");
  const noMatchSearch = noMatchEvents.find((e) => e.event_type === "snapshot" && e.payload.kind === "search");
  expect(noMatchSearch).toBeTruthy();
  const suggestedDishes = noMatchSearch.payload.result.restaurants.flatMap((r) => r.dishes);
  expect(suggestedDishes.length).toBeGreaterThan(0);
  expect(suggestedDishes.every(dish => dish.price < 350)).toBe(true);
  expect(suggestedDishes.every((d) => d.jain_status === true && !d.listed_allergens?.includes("peanut"))).toBe(true);
  expect(noMatchEvents.some((e) => e.event_type === "snapshot" && e.payload.kind === "cart" && e.payload.cart.items.length > 0)).toBe(false);

  const outOfBudget = await dinnerTurn("budget", 0, "some spicy food under 1 in 30 minutes");
  const result = outOfBudget.find(e=>e.payload.kind==="search");
  expect(result.payload.result.restaurants).toEqual([]);
  const venue = await dinnerTurn("venue",0,"order from Imaginary Cafe 404, any recommendation");
  expect(venue.find(e=>e.payload.kind==="search").payload.result.restaurants).toEqual([]);
  expect(venue.find(e=>e.event_type==="message").payload.text).toContain("Imaginary Cafe 404");
}
