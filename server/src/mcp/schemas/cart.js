import { z } from "zod";
import { idText, limitSchema } from "./common.js";

export const addShape = {
  dish_id: idText,
  quantity: z.int().positive().optional(),
  restaurant_id: idText.optional(),
  context_id: idText.optional(),
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

export const viewShape = {};

export const updateCartItemShape = {
  dish_id: idText,
  quantity: z.int().positive(),
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

export const removeCartItemShape = {
  dish_id: idText,
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

export const replaceCartItemShape = {
  old_dish_id: idText,
  new_dish_id: idText,
  require_less_spicy: z.boolean().optional(),
  quantity: z.int().positive().optional(),
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

export const clearCartShape = {
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

export const constraintsShape = {
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  allergens: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  limits: z.array(limitSchema).max(20).optional(),
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

export const resolveContextShape = {
  context_id: idText,
  expected_cart_version: z.int().nonnegative(),
  operation_id: idText,
  decision: z.enum(["apply", "abandon"]),
};
