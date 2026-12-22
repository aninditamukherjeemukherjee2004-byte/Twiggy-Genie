import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";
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
import { cancelOrder, listOrders, trackOrder } from "../services/commerce/lifecycle.js";
import { previewOrder } from "../services/commerce/preview.js";

const idText = z.string().trim().min(1).max(128);
const writeMeta = {
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

const addSchema = z.strictObject({
  dish_id: idText,
  quantity: z.int().positive().optional(),
  restaurant_id: idText.optional(),
  context_id: idText.optional(),
  ...writeMeta,
});

const updateItemSchema = z.strictObject({
  quantity: z.int().positive(),
  ...writeMeta,
});

const removeItemSchema = z.strictObject({
  ...writeMeta,
});

const replaceItemSchema = z.strictObject({
  old_dish_id: idText,
  new_dish_id: idText,
  quantity: z.int().positive().optional(),
  ...writeMeta,
});

const clearCartSchema = z.strictObject({
  ...writeMeta,
});

const limitSchema = z
  .strictObject({
    amount: z
      .number()
      .finite()
      .min(0)
      .max(90071992547409)
      .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6),
    comparison: z.enum(["lt", "lte"]),
    scope: z.enum(["order", "unit", "person"]),
    diners: z.int().positive().optional(),
  })
  .refine((limit) => limit.scope !== "person" || limit.diners !== undefined, {
    message: "Person-scoped limits require diners",
  });

const constraintsSchema = z.strictObject({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  allergens: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  limits: z.array(limitSchema).max(20).optional(),
  ...writeMeta,
});

const previewSchema = z.strictObject({
  ...writeMeta,
});

const placeSchema = z.strictObject({
  confirmation_id: idText,
  operation_id: idText.optional(),
  challenge_response: z
    .strictObject({
      challenge_id: idText,
      event_id: idText,
      choice: z.literal("accept"),
    })
    .optional(),
});

const cancelSchema = z.strictObject({
  expected_status_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
});

/**
 * Create Express routes for cart management, order preview, checkout, tracking, and cancellation.
 */
export function commerceRoutes(tokenService, sessionService, allowedOrigin, settings) {
  const router = Router();
  const requireAuth = authenticate(tokenService, sessionService, allowedOrigin);

  router.get("/cart", requireAuth, async (_req, res) => {
    res.json(await viewCart(res.locals.user, settings));
  });

  router.post("/cart/items", requireAuth, async (req, res) => {
    const input = addSchema.parse(req.body);
    res.json(await addToCart(res.locals.user, input, settings));
  });

  router.patch("/cart/items/:dishId", requireAuth, async (req, res) => {
    const dishId = idText.parse(req.params.dishId);
    const input = updateItemSchema.parse(req.body);
    res.json(await updateCartItem(res.locals.user, { ...input, dish_id: dishId }, settings));
  });

  router.delete("/cart/items/:dishId", requireAuth, async (req, res) => {
    const dishId = idText.parse(req.params.dishId);
    const input = removeItemSchema.parse(req.body ?? {});
    res.json(await removeFromCart(res.locals.user, { ...input, dish_id: dishId }, settings));
  });

  router.post("/cart/replace", requireAuth, async (req, res) => {
    const input = replaceItemSchema.parse(req.body);
    res.json(await replaceCartItem(res.locals.user, input, settings));
  });

  router.delete("/cart", requireAuth, async (req, res) => {
    const input = clearCartSchema.parse(req.body ?? {});
    res.json(await clearCart(res.locals.user, input, settings));
  });

  router.put("/cart/constraints", requireAuth, async (req, res) => {
    const input = constraintsSchema.parse(req.body);
    res.json(await setOrderConstraints(res.locals.user, input, settings));
  });

  router.post("/orders/preview", requireAuth, async (req, res) => {
    const input = previewSchema.parse(req.body ?? {});
    res.json(await previewOrder(res.locals.user, input, settings, "mcp"));
  });

  router.post("/orders", requireAuth, async (req, res) => {
    const input = placeSchema.parse(req.body);
    const outcome = await placeOrder(res.locals.user, input, settings, "mcp");
    if ("code" in outcome && outcome.code === "HIGH_VALUE_CONFIRMATION_REQUIRED") {
      res.status(202).json(outcome);
      return;
    }
    res.status(201).json(outcome);
  });

  router.get("/orders", requireAuth, async (_req, res) => {
    res.json({ orders: await listOrders(res.locals.user, settings.operations.limits.page_size) });
  });

  router.get("/orders/:orderId", requireAuth, async (req, res) => {
    const orderId = idText.parse(req.params.orderId);
    res.json(await trackOrder(res.locals.user, orderId));
  });

  router.post("/orders/:orderId/cancel", requireAuth, async (req, res) => {
    const orderId = idText.parse(req.params.orderId);
    const input = cancelSchema.parse(req.body ?? {});
    res.json(await cancelOrder(res.locals.user, { ...input, order_id: orderId }, settings));
  });

  return router;
}
