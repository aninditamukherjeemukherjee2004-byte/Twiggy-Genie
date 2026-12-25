import { z } from "zod";
import { placeOrder } from "../../services/commerce/checkout.js";
import { cancelOrder, trackOrder } from "../../services/commerce/lifecycle.js";
import { previewOrder } from "../../services/commerce/preview.js";
import { cancelShape, placeShape, previewShape, trackShape } from "../schemas/orders.js";

/**
 * Register order preview, checkout, tracking, and cancellation MCP tools.
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server
 * @param {{ user: object, channel: "mcp" | "genie", settings: object, wrap: Function }} ctx
 */
export function registerOrderTools(server, { user, channel, settings, wrap }) {
  server.registerTool(
    "preview_order",
    {
      description: "Generate a single-use expiring preview for the current cart.",
      inputSchema: previewShape,
    },
    wrap(z.strictObject(previewShape), (args) => previewOrder(user, args, settings, channel))
  );

  server.registerTool(
    "place_order",
    {
      description: "Place an order from a valid preview confirmation_id.",
      inputSchema: placeShape,
    },
    wrap(z.strictObject(placeShape), (args) => placeOrder(user, args, settings, channel))
  );

  server.registerTool(
    "track_order",
    {
      description: "Track an owner-scoped order's current lifecycle status.",
      inputSchema: trackShape,
    },
    wrap(z.strictObject(trackShape), (args) => trackOrder(user, args.order_id))
  );

  server.registerTool(
    "cancel_order",
    { description: "Cancel an order before dispatch.", inputSchema: cancelShape },
    wrap(z.strictObject(cancelShape), (args) => cancelOrder(user, args, settings))
  );
}
