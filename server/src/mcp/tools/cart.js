import { z } from "zod";
import {
  addToCart,
  clearCart,
  removeFromCart,
  replaceCartItem,
  setOrderConstraints,
  updateCartItem,
  viewCart,
} from "../../services/commerce/draft.js";
import { resolveContext } from "../../services/search/contexts.js";
import {
  addShape,
  clearCartShape,
  constraintsShape,
  removeCartItemShape,
  replaceCartItemShape,
  resolveContextShape,
  updateCartItemShape,
  viewShape,
} from "../schemas/cart.js";

/**
 * Register cart draft mutation, constraint, and search-context resolution MCP tools.
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server
 * @param {{ user: object, settings: object, wrap: Function }} ctx
 */
export function registerCartTools(server, { user, settings, wrap }) {
  server.registerTool(
    "add_to_cart",
    { description: "Add an eligible dish to the user's cart.", inputSchema: addShape },
    wrap(z.strictObject(addShape), (args) => addToCart(user, args, settings))
  );

  server.registerTool(
    "view_cart",
    {
      description: "View the current cart, totals, limits, and blocking reasons.",
      inputSchema: viewShape,
    },
    wrap(z.strictObject(viewShape), () => viewCart(user, settings))
  );

  server.registerTool(
    "update_cart_item",
    {
      description: "Set the absolute quantity of an item in the cart.",
      inputSchema: updateCartItemShape,
    },
    wrap(z.strictObject(updateCartItemShape), (args) => updateCartItem(user, args, settings))
  );

  server.registerTool(
    "remove_from_cart",
    { description: "Remove an item from the cart.", inputSchema: removeCartItemShape },
    wrap(z.strictObject(removeCartItemShape), (args) => removeFromCart(user, args, settings))
  );

  server.registerTool(
    "replace_cart_item",
    {
      description: "Atomically replace one cart item with another dish.",
      inputSchema: replaceCartItemShape,
    },
    wrap(z.strictObject(replaceCartItemShape), (args) => replaceCartItem(user, args, settings))
  );

  server.registerTool(
    "clear_cart",
    {
      description: "Clear all items from the cart while preserving constraints.",
      inputSchema: clearCartShape,
    },
    wrap(z.strictObject(clearCartShape), (args) => clearCart(user, args, settings))
  );

  server.registerTool(
    "set_order_constraints",
    {
      description: "Persist stricter dietary, allergen, or spending limits on the draft.",
      inputSchema: constraintsShape,
    },
    wrap(z.strictObject(constraintsShape), (args) => setOrderConstraints(user, args, settings))
  );

  server.registerTool(
    "resolve_context",
    {
      description: "Explicitly apply or abandon a pending restricted search context.",
      inputSchema: resolveContextShape,
    },
    wrap(z.strictObject(resolveContextShape), (args) => resolveContext(user, args, settings))
  );
}
