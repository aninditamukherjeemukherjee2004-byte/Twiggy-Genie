import { z } from "zod";
import { limitSchema } from "./common.js";

const text = z.string();
const amount = z.number().nonnegative();
const flag = z.boolean();
const strings = z.array(text);
const restrictions = z.object({ diet: text, allergens: strings, limits: z.array(limitSchema) });
const dish = z.object({
  dish_id: text,
  restaurant_id: text,
  display_name: text,
  price: amount,
  currency: z.literal("INR"),
  diet_class: text,
  jain_status: z.union([flag, z.null().describe("Unknown Jain status")]),
  listed_allergens: z.union([strings, z.null().describe("No allergen coverage")]),
  coverage_status: text,
  spice: amount.optional(),
  rating: amount.optional(),
  prep_minutes: amount.optional(),
  travel_minutes: amount.optional(),
  eta_minutes: amount.optional(),
  eligible: flag,
  reason_codes: strings,
  evidence_id: text,
  catalogue_revision: text,
});
const restaurant = z.object({ restaurant_id: text, name: text, dishes: z.array(dish) });
const lines = {
  items: z.array(
    z.object({
      dish_id: text,
      name: text,
      quantity: z.int().positive(),
      unit_price: amount,
      line_total: amount,
    })
  ),
  charge_lines: z.array(z.object({ label: text, amount: z.number() })),
  total: amount,
  currency: z.literal("INR"),
};
const cart = z.object({
  ...lines,
  draft_id: text,
  cart_version: z.int(),
  restaurant_id: z.union([text, z.null().describe("Empty cart")]),
  subtotal: amount,
  active_limits: z.array(limitSchema),
  blocking_reasons: strings,
  can_preview: flag,
});
const preview = z.object({
  confirmation_id: text,
  cart,
  masked_destination: text,
  eta_minutes: amount,
  prep_minutes: amount,
  travel_minutes: amount,
  effective_restrictions: restrictions,
  expires_at: text,
  requires_high_value_ack: flag,
  stage: text,
  pending_action_id: text,
});
const order = z.object({
  ...lines,
  order_id: text,
  status: text,
  status_version: z.int(),
  placed_at: text,
  eta_minutes: amount,
  prep_minutes: amount.optional(),
  travel_minutes: amount.optional(),
  delivery_at: text.optional(),
  next_transition_at: text.optional(),
  cancellable: flag,
});
const challenge = z.object({
  code: z.literal("HIGH_VALUE_CONFIRMATION_REQUIRED"),
  challenge_id: text,
  amount,
  expires_at: text,
  next_action: text,
});
const context = z.object({ context_id: text, status: text, cart });
const success = {
  search_restaurants: z.object({
    restaurants: z.array(restaurant),
    context_id: text.optional(),
    applied_constraints: restrictions,
    retrieval_mode: text,
    catalogue_revision: text,
    allergen_exclusions: z
      .object({ count: z.int(), allergens: strings, unknown_coverage: flag, sample_names: strings })
      .optional(),
    suggestion_context: z
      .object({
        mode: text,
        relaxed_filters: strings,
        requested_query: text.optional(),
      })
      .optional(),
  }),
  get_menu: restaurant.extend({ open_status: text, catalogue_revision: text }),
  add_to_cart: cart,
  view_cart: cart,
  update_cart_item: cart,
  remove_from_cart: cart,
  replace_cart_item: cart,
  clear_cart: cart,
  set_order_constraints: cart,
  resolve_context: context,
  preview_order: preview,
  place_order: [order, challenge],
  track_order: order,
  cancel_order: order,
  get_operation: z.object({
    status: text,
    operation_id: text.optional(),
    confirmation_id: text.optional(),
    order_id: text.optional(),
    updated_at: text.optional(),
    reason: text.optional(),
    result: z.union([cart, preview, order, context, challenge]).optional(),
  }),
};

// The SDK client also validates structuredContent on isError responses.
const failure = z.object({
  code: text,
  safe_message: text,
  retryable: flag,
  request_id: text,
  recovery_action: text,
  field_errors: strings.optional(),
  current_version: z.int().optional(),
});
function toolOutput(schema) {
  const variants = [...(Array.isArray(schema) ? schema : [schema]), failure];
  const shape = Object.assign({}, ...variants.map((v) => v.shape));
  return z
    .object(shape)
    .partial()
    .refine((value) => variants.some((v) => v.safeParse(value).success))
    .meta({
      anyOf: variants.map((v) => {
        const { properties, required } = z.toJSONSchema(v, { target: "draft-7" });
        return { type: "object", properties, required, additionalProperties: false };
      }),
    });
}
export const outputs = Object.fromEntries(
  Object.entries(success).map(([name, schema]) => [name, toolOutput(schema)])
);
