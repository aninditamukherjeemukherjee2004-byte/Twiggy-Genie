import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Cart, Confirmation, OperationReceipt, Order } from "../models/index.js";
import { placeOrder } from "../services/commerce/checkout.js";
import {
  addToCart,
  clearCart,
  removeFromCart,
  replaceCartItem,
  setOrderConstraints,
  updateCartItem,
  viewCart,
} from "../services/commerce/draft.js";
import { cancelOrder, trackOrder } from "../services/commerce/lifecycle.js";
import { previewOrder } from "../services/commerce/preview.js";
import { effectiveRestrictions, intersectDiet, serializeLimits } from "../services/commerce/pricing.js";
import { search } from "../services/commerce/search.js";
import { registerSearchContext, resolveContext } from "../services/search/contexts.js";
import { buildDishEvidence } from "../services/search/evidence.js";
import { createQdrantClient } from "../services/search/index.js";
import { createHttpEmbedder, hybridSearch } from "../services/search/retrieve.js";
import { toolError, toolSuccess } from "./results.js";

const idText = z.string().trim().min(1).max(128);
const moneyNumber = z
  .number()
  .finite()
  .min(0)
  .max(90071992547409)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6);

const limitSchema = z
  .strictObject({
    amount: moneyNumber,
    comparison: z.enum(["lt", "lte"]),
    scope: z.enum(["order", "unit", "person"]),
    diners: z.int().positive().optional(),
  })
  .refine((l) => l.scope !== "person" || l.diners !== undefined);

const searchShape = {
  query: z.string().trim().min(1).max(200).optional(),
  city: z.string().trim().min(1).max(100).optional(),
  cuisine: z.string().trim().min(1).max(100).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  veg_only: z.boolean().optional(),
  excluded_allergens: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_price: moneyNumber.optional(),
  max_total: moneyNumber.optional(),
  quantity: z.int().positive().optional(),
  max_eta: z.int().nonnegative().optional(),
  limit: z.int().positive().max(100).optional(),
  cursor: z.string().trim().min(1).max(256).optional(),
  purpose: z.enum(["browse", "order"]).optional(),
  order_limit: limitSchema.optional(),
};

const menuShape = {
  restaurant_id: idText,
  query: z.string().trim().min(1).max(200).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  excluded_allergens: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  max_price: moneyNumber.optional(),
  max_eta: z.int().nonnegative().optional(),
  cursor: z.string().trim().min(1).max(256).optional(),
};

const addShape = {
  dish_id: idText,
  quantity: z.int().positive().optional(),
  restaurant_id: idText.optional(),
  context_id: idText.optional(),
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

const viewShape = {};

const previewShape = {
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

const placeShape = {
  confirmation_id: idText,
  operation_id: idText.optional(),
  challenge_response: z
    .strictObject({
      challenge_id: idText,
      event_id: idText,
      choice: z.literal("accept"),
    })
    .optional(),
};

const trackShape = {
  order_id: idText,
};

const cancelShape = {
  order_id: idText,
  expected_status_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

const updateCartItemShape = {
  dish_id: idText,
  quantity: z.int().positive(),
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

const removeCartItemShape = {
  dish_id: idText,
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

const replaceCartItemShape = {
  old_dish_id: idText,
  new_dish_id: idText,
  quantity: z.int().positive().optional(),
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

const clearCartShape = {
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

const constraintsShape = {
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  allergens: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  limits: z.array(limitSchema).max(20).optional(),
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

const getOperationShape = {
  operation_id: idText.optional(),
  confirmation_id: idText.optional(),
};

const resolveContextShape = {
  context_id: idText,
  expected_cart_version: z.int().nonnegative(),
  operation_id: idText,
  decision: z.enum(["apply", "abandon"]),
};

/**
 * Create a request-scoped McpServer instance bound to the authenticated user and channel.
 * @param {{ user: object, channel: "mcp" | "genie", requestId: string, settings: object }} context
 */
export function createMcpServer({ user, channel, requestId, settings }) {
  const server = new McpServer({ name: "twiggy-genie", version: "1.0.0" });

  const wrap = (schema, handler) => async (args) => {
    try {
      const parsed = schema.parse(args ?? {});
      return toolSuccess(await handler(parsed));
    } catch (err) {
      return toolError(err, requestId);
    }
  };

  server.registerTool(
    "search_restaurants",
    {
      description: "Search open restaurants and eligible dishes in the user's city.",
      inputSchema: searchShape,
    },
    wrap(z.strictObject(searchShape), async (args) => {
      let cart = await Cart.findOne({ userId: user._id });
      if (!cart) {
        cart = await Cart.create({ userId: user._id });
      }
      const effective = effectiveRestrictions(user, cart.constraints);
      const requestedDiet = args.veg_only ? "veg" : args.diet;
      const mergedDiet = intersectDiet(effective.diet, requestedDiet);
      const mergedAllergens = [
        ...new Set([
          ...effective.allergens,
          ...(args.excluded_allergens ?? []).map((a) => a.toLowerCase().trim()),
        ]),
      ].sort();
      const mergedLimits = [...effective.limits];
      if (args.order_limit) {
        mergedLimits.push({
          amountPaise: Math.round(args.order_limit.amount * 100),
          comparison: args.order_limit.comparison,
          scope: args.order_limit.scope,
          ...(args.order_limit.diners !== undefined ? { diners: args.order_limit.diners } : {}),
        });
      }

      const filters = {
        q: args.query,
        cuisine: args.cuisine,
        diet: mergedDiet,
        allergens: mergedAllergens,
        minRating: args.min_rating,
        maxPrice: args.max_price,
        maxEta: args.max_eta,
      };

      const limit = args.limit ?? settings.operations.limits.page_size;
      const qdrantClient = createQdrantClient(settings);
      const aiEmbedFn = settings.AI_SERVICE_URL
        ? createHttpEmbedder(settings.AI_SERVICE_URL, settings.operations.retry.read.dependency_timeout_ms)
        : null;

      const raw = await hybridSearch({
        user,
        filters,
        limit,
        settings,
        qdrantClient,
        aiEmbedFn,
      });

      const grouped = new Map();
      for (const dish of raw.dishes.slice(0, limit)) {
        let group = grouped.get(dish.restaurant_id);
        if (!group) {
          group = {
            restaurant_id: dish.restaurant_id,
            name: dish.restaurantName,
            dishes: [],
          };
          grouped.set(dish.restaurant_id, group);
        }
        group.dishes.push(buildDishEvidence(dish, raw.revision));
      }

      const hasRestrictions = Boolean(
        requestedDiet || args.excluded_allergens?.length || args.order_limit
      );
      let contextId;
      if (args.purpose === "order" || (args.purpose !== "browse" && hasRestrictions)) {
        const ctx = await registerSearchContext({
          user,
          draftId: cart.draftId,
          catalogueRevision: raw.revision,
          purpose: "order",
          restrictions: {
            diet: mergedDiet,
            allergens: mergedAllergens,
            limits: mergedLimits,
          },
          ttlSeconds: settings.operations.auth.preview_ttl_seconds,
        });
        contextId = ctx.contextId;
      }

      return {
        restaurants: [...grouped.values()],
        ...(contextId ? { context_id: contextId } : {}),
        applied_constraints: {
          diet: mergedDiet,
          allergens: mergedAllergens,
          limits: serializeLimits(mergedLimits),
        },
        retrieval_mode: raw.retrieval_mode,
        catalogue_revision: raw.revision,
      };
    })
  );

  server.registerTool(
    "get_menu",
    {
      description: "Get a restaurant's menu with live dish eligibility and pricing.",
      inputSchema: menuShape,
    },
    wrap(z.strictObject(menuShape), async (args) => {
      const cart = await Cart.findOne({ userId: user._id });
      const effective = effectiveRestrictions(user, cart?.constraints);
      const res = await search(
        user,
        {
          restaurantId: args.restaurant_id,
          q: args.query,
          diet: args.diet ?? effective.diet,
          allergens: [...new Set([...effective.allergens, ...(args.excluded_allergens ?? [])])],
          maxPrice: args.max_price,
          maxEta: args.max_eta,
        },
        "menu",
        settings.operations.eta
      );

      if (!res) {
        throw Object.assign(new Error("Restaurant unavailable"), {
          status: 404,
          code: "RESTAURANT_UNAVAILABLE",
          recoveryAction: "Choose an open restaurant in your city.",
        });
      }

      return {
        restaurant_id: res.restaurant.id,
        name: res.restaurant.name,
        open_status: res.restaurant.is_open ? "open" : "closed",
        dishes: res.items.map((dish) => buildDishEvidence(dish, res.revision)),
        catalogue_revision: res.revision,
      };
    })
  );

  server.registerTool(
    "add_to_cart",
    { description: "Add an eligible dish to the user's cart.", inputSchema: addShape },
    wrap(z.strictObject(addShape), (args) => addToCart(user, args, settings))
  );

  server.registerTool(
    "view_cart",
    { description: "View the current cart, totals, limits, and blocking reasons.", inputSchema: viewShape },
    wrap(z.strictObject(viewShape), () => viewCart(user, settings))
  );

  server.registerTool(
    "preview_order",
    { description: "Generate a single-use expiring preview for the current cart.", inputSchema: previewShape },
    wrap(z.strictObject(previewShape), (args) => previewOrder(user, args, settings, channel))
  );

  server.registerTool(
    "place_order",
    { description: "Place an order from a valid preview confirmation_id.", inputSchema: placeShape },
    wrap(z.strictObject(placeShape), (args) => placeOrder(user, args, settings, channel))
  );

  server.registerTool(
    "track_order",
    { description: "Track an owner-scoped order's current lifecycle status.", inputSchema: trackShape },
    wrap(z.strictObject(trackShape), (args) => trackOrder(user, args.order_id))
  );

  server.registerTool(
    "cancel_order",
    { description: "Cancel an order before dispatch.", inputSchema: cancelShape },
    wrap(z.strictObject(cancelShape), (args) => cancelOrder(user, args, settings))
  );

  server.registerTool(
    "update_cart_item",
    { description: "Set the absolute quantity of an item in the cart.", inputSchema: updateCartItemShape },
    wrap(z.strictObject(updateCartItemShape), (args) => updateCartItem(user, args, settings))
  );

  server.registerTool(
    "remove_from_cart",
    { description: "Remove an item from the cart.", inputSchema: removeCartItemShape },
    wrap(z.strictObject(removeCartItemShape), (args) => removeFromCart(user, args, settings))
  );

  server.registerTool(
    "replace_cart_item",
    { description: "Atomically replace one cart item with another dish.", inputSchema: replaceCartItemShape },
    wrap(z.strictObject(replaceCartItemShape), (args) => replaceCartItem(user, args, settings))
  );

  server.registerTool(
    "clear_cart",
    { description: "Clear all items from the cart while preserving constraints.", inputSchema: clearCartShape },
    wrap(z.strictObject(clearCartShape), (args) => clearCart(user, args, settings))
  );

  server.registerTool(
    "set_order_constraints",
    { description: "Persist stricter dietary, allergen, or spending limits on the draft.", inputSchema: constraintsShape },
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

  server.registerTool(
    "get_operation",
    { description: "Recover the outcome of an operation_id or confirmation_id.", inputSchema: getOperationShape },
    wrap(
      z
        .strictObject(getOperationShape)
        .refine((v) => Boolean(v.operation_id) !== Boolean(v.confirmation_id), {
          message: "Provide exactly one of operation_id or confirmation_id",
        }),
      async (args) => {
        if (args.operation_id) {
          const receipt = await OperationReceipt.findOne({
            userId: user._id,
            operationId: args.operation_id,
          });
          if (!receipt) {
            throw Object.assign(new Error("Operation not found"), {
              status: 404,
              code: "OPERATION_NOT_FOUND",
              recoveryAction: "Check the operation_id or reload cart/orders.",
            });
          }
          return {
            operation_id: receipt.operationId,
            status: receipt.status,
            updated_at: receipt.updatedAt.toISOString(),
            result: receipt.result,
          };
        }

        const conf = await Confirmation.findOne({
          userId: user._id,
          confirmationId: args.confirmation_id,
        });
        if (!conf) {
          throw Object.assign(new Error("Confirmation not found"), {
            status: 404,
            code: "CONFIRMATION_NOT_FOUND",
            recoveryAction: "Check order history or create a new preview.",
          });
        }
        if (conf.consumedAt) {
          const order = await Order.findOne({
            userId: user._id,
            confirmationId: conf.confirmationId,
          });
          return {
            confirmation_id: conf.confirmationId,
            status: "committed",
            ...(order ? { order_id: order.orderId } : {}),
          };
        }
        if (conf.expiresAt <= new Date()) {
          return {
            confirmation_id: conf.confirmationId,
            status: "rejected",
            reason: "PREVIEW_EXPIRED",
          };
        }
        return {
          confirmation_id: conf.confirmationId,
          status: conf.stage === "awaiting_challenge" ? "awaiting_challenge" : "pending",
        };
      }
    )
  );

  return server;
}
