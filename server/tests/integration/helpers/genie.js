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
}
