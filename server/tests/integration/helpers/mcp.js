import { Client } from "@modelcontextprotocol/sdk/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect } from "vitest";
import { commerceValidators } from "../../../src/config/contracts.js";
import { catalogueCollections } from "../../../src/db/indexes.js";
import { activeCatalogue } from "../../../src/services/catalogue/publish.js";

/**
 * Connect a real MCP client to /mcp over Streamable HTTP and verify
 * schema discovery, required commerce flow, skipped-search guardrails,
 * and cross-user isolation.
 * @param {string} baseUrl
 * @returns {Promise<void>}
 */
export async function checkMcp(baseUrl) {
  const unauth = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
  });
  expect(unauth.status).toBe(401);

  const mint = async (profile) => {
    const res = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
    });
    expect(res.status).toBe(200);
    return (await res.json()).token;
  };

  const tokenA = await mint({
    diet: "veg",
    city: "Bengaluru",
    allergens: ["peanut"],
    budget: 2000,
  });
  const tokenB = await mint({
    diet: "veg",
    city: "Bengaluru",
    allergens: [],
    budget: 2000,
  });

  const connectClient = async (token) => {
    const client = new Client({ name: "mcp-integration-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    return { client, transport };
  };

  const { client: clientA, transport: transportA } = await connectClient(tokenA);
  const { client: clientB, transport: transportB } = await connectClient(tokenB);

  try {
    const { tools } = await clientA.listTools();
    for (const tool of tools) {
      expect(tool.outputSchema, tool.name).toMatchObject({ type: "object" });
      expect(Object.keys(tool.outputSchema.properties).length).toBeGreaterThan(0);
    }
    const names = new Set(tools.map((t) => t.name));
    for (const required of [
      "search_restaurants",
      "get_menu",
      "add_to_cart",
      "view_cart",
      "preview_order",
      "place_order",
      "track_order",
      "cancel_order",
      "update_cart_item",
      "remove_from_cart",
      "replace_cart_item",
      "clear_cart",
      "set_order_constraints",
      "get_operation",
    ]) {
      expect(names.has(required), `Missing MCP tool ${required}`).toBe(true);
    }

    const searchRes = await clientA.callTool({
      name: "search_restaurants",
      arguments: { cuisine: "South Indian" },
    });
    expect(searchRes.isError).not.toBe(true);
    expect(commerceValidators.get("SearchResult")(searchRes.structuredContent)).toBe(true);
    expect(searchRes.structuredContent.restaurants.length).toBeGreaterThan(0);

    const firstRest = searchRes.structuredContent.restaurants[0];
    // Even when no cuisine matches, never relax the user's caps or silently change venues.
    for (const filters of [
      { restaurant_name: "A venue absent from this release" },
      { cuisine: "Unavailable cuisine", max_price: 1 },
      { cuisine: "Unavailable cuisine", max_eta: 0 },
      { quantity: 100 },
    ]) {
      const result = await clientA.callTool({
        name: "search_restaurants",
        arguments: { ...filters, purpose: "browse" },
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent.restaurants).toEqual([]);
    }
    const alternatives = await clientA.callTool({
      name: "search_restaurants",
      arguments: {
        purpose: "browse",
        cuisine: "Unavailable cuisine",
        order_limit: { scope: "order", comparison: "lt", amount: 300 },
      },
    });
    const dishes = alternatives.structuredContent.restaurants.flatMap((r) => r.dishes);
    expect(dishes.length).toBeGreaterThan(0);
    expect(dishes.every((d) => d.price < 300 && d.diet_class === "veg")).toBe(true);
    const menuRes = await clientA.callTool({
      name: "get_menu",
      arguments: { restaurant_id: firstRest.restaurant_id },
    });
    expect(menuRes.isError).not.toBe(true);
    expect(commerceValidators.get("MenuResult")(menuRes.structuredContent)).toBe(true);

    const chosenDish = menuRes.structuredContent.dishes[0];
    expect(chosenDish.travel_minutes + chosenDish.prep_minutes).toBe(chosenDish.eta_minutes);

    const cappedSearch = await clientA.callTool({
      name: "search_restaurants",
      arguments: {
        purpose: "browse",
        order_limit: { amount: 250, comparison: "lt", scope: "unit" },
      },
    });
    expect(cappedSearch.isError).not.toBe(true);
    for (const rest of cappedSearch.structuredContent.restaurants) {
      for (const dish of rest.dishes) {
        expect(dish.price).toBeLessThan(250);
      }
    }

    const addRes = await clientA.callTool({
      name: "add_to_cart",
      arguments: { dish_id: chosenDish.dish_id, quantity: 1 },
    });
    expect(addRes.isError).not.toBe(true);
    expect(commerceValidators.get("Cart")(addRes.structuredContent)).toBe(true);

    const viewRes = await clientA.callTool({ name: "view_cart", arguments: {} });
    expect(viewRes.isError).not.toBe(true);
    expect(viewRes.structuredContent.items[0].dish_id).toBe(chosenDish.dish_id);

    const previewRes = await clientA.callTool({ name: "preview_order", arguments: {} });
    expect(previewRes.isError).not.toBe(true);
    expect(commerceValidators.get("Preview")(previewRes.structuredContent)).toBe(true);

    const confirmationId = previewRes.structuredContent.confirmation_id;

    // Foreign client cannot place using clientA's confirmation_id
    const foreignPlace = await clientB.callTool({
      name: "place_order",
      arguments: { confirmation_id: confirmationId },
    });
    expect(foreignPlace.isError).toBe(true);
    expect(foreignPlace.structuredContent.code).toBe("CONFIRMATION_NOT_FOUND");

    const placeRes = await clientA.callTool({
      name: "place_order",
      arguments: { confirmation_id: confirmationId, operation_id: "mcp-place-1" },
    });
    expect(placeRes.isError).not.toBe(true);
    expect(commerceValidators.get("Order")(placeRes.structuredContent)).toBe(true);

    const orderId = placeRes.structuredContent.order_id;

    const opById = await clientA.callTool({
      name: "get_operation",
      arguments: { operation_id: "mcp-place-1" },
    });
    expect(opById.isError).not.toBe(true);
    expect(opById.structuredContent.status).toBe("committed");

    const opByConf = await clientA.callTool({
      name: "get_operation",
      arguments: { confirmation_id: confirmationId },
    });
    expect(opByConf.isError).not.toBe(true);
    expect(opByConf.structuredContent.order_id).toBe(orderId);

    const trackRes = await clientA.callTool({
      name: "track_order",
      arguments: { order_id: orderId },
    });
    expect(trackRes.isError).not.toBe(true);
    expect(trackRes.structuredContent.status).toBe("PLACED");

    const cancelRes = await clientA.callTool({
      name: "cancel_order",
      arguments: { order_id: orderId },
    });
    expect(cancelRes.isError).not.toBe(true);
    expect(cancelRes.structuredContent.status).toBe("CANCELLED");

    // Skipped-search guardrail: direct add of a nonveg dish by a veg user must fail
    const head = await activeCatalogue();
    const nonvegDish = await catalogueCollections().dishes.findOne({
      revision: head.revision,
      veg_type: "nonveg",
    });
    if (nonvegDish) {
      const blockedAdd = await clientA.callTool({
        name: "add_to_cart",
        arguments: { dish_id: nonvegDish.id, quantity: 1 },
      });
      expect(blockedAdd.isError).toBe(true);
      expect(blockedAdd.structuredContent.code).toBe("CART_POLICY_VIOLATION");
    }
  } finally {
    await transportA.close();
    await transportB.close();
  }
}
