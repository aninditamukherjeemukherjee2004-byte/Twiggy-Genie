import { z } from "zod";
import { idText, limitSchema, moneyNumber } from "./common.js";

export const searchShape = {
  restaurant_name: z.string().trim().min(1).max(200).optional(),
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
  min_spice: z.int().min(0).max(5).optional(),
  limit: z.int().positive().max(100).optional(),
  cursor: z.string().trim().min(1).max(256).optional(),
  purpose: z.enum(["browse", "order"]).optional(),
  order_limit: limitSchema.optional(),
};

export const menuShape = {
  restaurant_id: idText,
  ...searchShape,
};
