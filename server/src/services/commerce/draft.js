import { randomUUID } from "node:crypto";
import { transaction } from "../../db/transactions.js";
import { Cart } from "../../models/index.js";
import { resolvePendingContext } from "../search/contexts.js";
import { evaluateCart, intersectDiet } from "./pricing.js";
import { canonicalFingerprint, lookupReceipt, storeReceipt } from "./receipts.js";

function domainError(status, code, message, recoveryAction, extra = {}) {
  return Object.assign(new Error(message), { status, code, recoveryAction, ...extra });
}

async function getOrCreateCart(userId, session) {
  let cart = await Cart.findOne({ userId }, null, { session });
  if (!cart) {
    [cart] = await Cart.create([{ userId }], { session });
  }
  return cart;
}

async function runCartMutation({ user, operationType, operationId, payload, expectedCartVersion, settings }, mutator) {
  const fingerprint = canonicalFingerprint(payload);
  const ttlMs = settings.operations.retry.write.reconciliation_ms;

  return transaction(async (session) => {
    if (operationId) {
      const existing = await lookupReceipt(user._id, operationType, operationId, fingerprint, session);
      if (existing) {
        return existing.result;
      }
    }

    const cart = await getOrCreateCart(user._id, session);
    if (expectedCartVersion !== undefined && cart.version !== expectedCartVersion) {
      throw domainError(
        409,
        "CART_VERSION_CONFLICT",
        "Cart has changed. Refresh and retry.",
        "Fetch the latest cart version and resubmit.",
        { currentVersion: cart.version }
      );
    }

    await mutator(cart, session);

    const evaluated = await evaluateCart(user, cart, settings.operations.eta, session);
    if (evaluated.cart.blocking_reasons.length > 0 && operationType !== "set_order_constraints" && operationType !== "remove_from_cart" && operationType !== "clear_cart") {
      throw domainError(
        422,
        "CART_POLICY_VIOLATION",
        evaluated.cart.blocking_reasons[0],
        "Adjust the item, quantity, or constraints and retry."
      );
    }

    cart.activePreviewGeneration += 1;
    await cart.save({ session });

    const finalState = await evaluateCart(user, cart, settings.operations.eta, session);

    if (operationId) {
      await storeReceipt(
        {
          userId: user._id,
          operationType,
          operationId,
          fingerprint,
          status: "committed",
          resultingRevision: cart.version,
          result: finalState.cart,
          ttlMs,
        },
        session
      );
    }

    return finalState.cart;
  });
}

/**
 * View the user's current cart with live eligibility and pricing.
 */
export async function viewCart(user, settings) {
  const cart = await getOrCreateCart(user._id);
  const { cart: serialized } = await evaluateCart(user, cart, settings.operations.eta);
  return serialized;
}

/**
 * Add a dish to the user's cart.
 */
export async function addToCart(user, input, settings) {
  const quantity = input.quantity ?? 1;
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > settings.operations.limits.max_quantity) {
    throw domainError(400, "INVALID_QUANTITY", "Quantity is out of allowed bounds", "Choose a valid positive integer quantity.");
  }

  return runCartMutation(
    {
      user,
      operationType: "add_to_cart",
      operationId: input.operation_id,
      payload: input,
      expectedCartVersion: input.expected_cart_version,
      settings,
    },
    async (cart, session) => {
      if (!cart.items.length) {
        cart.constraints.limits = [];
      }
      const pendingCtx = await resolvePendingContext(user, cart.draftId, input.context_id, session);
      if (pendingCtx) {
        cart.constraints.diet = intersectDiet(
          user.diet,
          intersectDiet(cart.constraints.diet ?? user.diet, pendingCtx.restrictions.diet)
        );
        cart.constraints.allergens = [
          ...new Set([...(cart.constraints.allergens ?? []), ...pendingCtx.restrictions.allergens]),
        ];
        pendingCtx.status = "applied";
        await pendingCtx.save({ session });
      }

      const { catalogueCollections } = await import("../../db/indexes.js");
      const { activeCatalogue } = await import("../catalogue/publish.js");
      const head = await activeCatalogue();
      if (!head) {
        throw domainError(503, "SERVICE_UNAVAILABLE", "Catalogue unavailable", "Retry shortly.");
      }

      const dish = await catalogueCollections().dishes.findOne(
        { revision: head.revision, id: input.dish_id },
        { session }
      );
      if (!dish) {
        throw domainError(404, "DISH_NOT_FOUND", "Dish not found", "Select an available dish.");
      }
      if (input.restaurant_id && input.restaurant_id !== dish.restaurant_id) {
        throw domainError(400, "RESTAURANT_MISMATCH", "Dish does not belong to the specified restaurant", "Verify the dish and restaurant IDs.");
      }
      if (cart.items.length > 0 && cart.restaurantId !== dish.restaurant_id) {
        throw domainError(
          409,
          "MIXED_RESTAURANT_CART",
          "Cart already contains items from another restaurant",
          "Clear the cart or complete the current order before switching restaurants."
        );
      }

      cart.restaurantId = dish.restaurant_id;
      const existing = cart.items.find((item) => item.dishId === dish.id);
      if (existing) {
        const nextQty = existing.quantity + quantity;
        if (nextQty > settings.operations.limits.max_quantity) {
          throw domainError(400, "INVALID_QUANTITY", "Combined quantity exceeds limit", "Reduce quantity.");
        }
        existing.quantity = nextQty;
      } else {
        cart.items.push({ dishId: dish.id, quantity });
      }
    }
  );
}

/**
 * Update an existing cart line's absolute quantity.
 */
export async function updateCartItem(user, input, settings) {
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1 || input.quantity > settings.operations.limits.max_quantity) {
    throw domainError(400, "INVALID_QUANTITY", "Quantity is out of allowed bounds", "Use remove_from_cart to delete an item.");
  }

  return runCartMutation(
    {
      user,
      operationType: "update_cart_item",
      operationId: input.operation_id,
      payload: input,
      expectedCartVersion: input.expected_cart_version,
      settings,
    },
    async (cart) => {
      const line = cart.items.find((item) => item.dishId === input.dish_id);
      if (!line) {
        throw domainError(404, "CART_ITEM_NOT_FOUND", "Item not in cart", "Add the item first.");
      }
      line.quantity = input.quantity;
    }
  );
}

/**
 * Remove a dish from the cart.
 */
export async function removeFromCart(user, input, settings) {
  return runCartMutation(
    {
      user,
      operationType: "remove_from_cart",
      operationId: input.operation_id,
      payload: input,
      expectedCartVersion: input.expected_cart_version,
      settings,
    },
    async (cart) => {
      const index = cart.items.findIndex((item) => item.dishId === input.dish_id);
      if (index === -1) {
        throw domainError(404, "CART_ITEM_NOT_FOUND", "Item not in cart", "Verify the dish ID.");
      }
      cart.items.splice(index, 1);
      if (!cart.items.length) {
        cart.restaurantId = undefined;
        cart.constraints.limits = [];
      }
    }
  );
}

/**
 * Atomically replace an item in the cart with another dish.
 */
export async function replaceCartItem(user, input, settings) {
  return runCartMutation(
    {
      user,
      operationType: "replace_cart_item",
      operationId: input.operation_id,
      payload: input,
      expectedCartVersion: input.expected_cart_version,
      settings,
    },
    async (cart, session) => {
      const index = cart.items.findIndex((item) => item.dishId === input.old_dish_id);
      if (index === -1) {
        throw domainError(404, "CART_ITEM_NOT_FOUND", "Original item not in cart", "Verify the item to replace.");
      }

      const quantity = input.quantity ?? cart.items[index].quantity;
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > settings.operations.limits.max_quantity) {
        throw domainError(400, "INVALID_QUANTITY", "Quantity is out of allowed bounds", "Choose a valid quantity.");
      }

      const { catalogueCollections } = await import("../../db/indexes.js");
      const { activeCatalogue } = await import("../catalogue/publish.js");
      const head = await activeCatalogue();
      if (!head) {
        throw domainError(503, "SERVICE_UNAVAILABLE", "Catalogue unavailable", "Retry shortly.");
      }

      const newDish = await catalogueCollections().dishes.findOne(
        { revision: head.revision, id: input.new_dish_id },
        { session }
      );
      if (!newDish) {
        throw domainError(404, "DISH_NOT_FOUND", "Replacement dish not found", "Choose an available dish.");
      }
      if (newDish.restaurant_id !== cart.restaurantId) {
        throw domainError(409, "MIXED_RESTAURANT_CART", "Replacement dish is from a different restaurant", "Choose a dish from the same restaurant.");
      }

      if (input.require_less_spicy) {
        const original = await catalogueCollections().dishes.findOne(
          { revision: head.revision, id: input.old_dish_id },
          { session }
        );
        if (
          !Number.isFinite(original?.spice_level) ||
          !Number.isFinite(newDish.spice_level) ||
          newDish.spice_level >= original.spice_level
        ) {
          throw domainError(422, "NOT_MILDER", "Cannot verify a lower spice level.", "Pick a milder dish.");
        }
      }
      cart.items.splice(index, 1);
      const existingNew = cart.items.find((item) => item.dishId === newDish.id);
      if (existingNew) {
        const nextQty = existingNew.quantity + quantity;
        if (nextQty > settings.operations.limits.max_quantity) {
          throw domainError(400, "INVALID_QUANTITY", "Combined quantity exceeds limit", "Reduce quantity.");
        }
        existingNew.quantity = nextQty;
      } else {
        cart.items.push({ dishId: newDish.id, quantity });
      }
    }
  );
}

/**
 * Clear all items and draft spending limits from the cart while preserving dietary/allergen safety constraints.
 */
export async function clearCart(user, input, settings) {
  return runCartMutation(
    {
      user,
      operationType: "clear_cart",
      operationId: input.operation_id,
      payload: input,
      expectedCartVersion: input.expected_cart_version,
      settings,
    },
    async (cart) => {
      cart.items = [];
      cart.restaurantId = undefined;
      cart.constraints.limits = [];
      cart.draftId = randomUUID();
    }
  );
}

/**
 * Persist stricter session constraints on the user's draft without weakening the profile.
 */
export async function setOrderConstraints(user, input, settings) {
  return runCartMutation(
    {
      user,
      operationType: "set_order_constraints",
      operationId: input.operation_id,
      payload: input,
      expectedCartVersion: input.expected_cart_version,
      settings,
    },
    async (cart) => {
      if (input.diet) {
        cart.constraints.diet = intersectDiet(user.diet, intersectDiet(cart.constraints.diet ?? user.diet, input.diet));
      }
      if (input.allergens?.length) {
        cart.constraints.allergens = [
          ...new Set([...(cart.constraints.allergens ?? []), ...input.allergens.map((a) => a.toLowerCase().trim())]),
        ];
      }
      if (input.limits !== undefined) {
        cart.constraints.limits = input.limits.map((limit) => ({
          amountPaise: Math.round(limit.amount * 100),
          comparison: limit.comparison,
          scope: limit.scope,
          ...(limit.diners !== undefined ? { diners: limit.diners } : {}),
        }));
      }
    }
  );
}
