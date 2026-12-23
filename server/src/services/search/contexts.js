import { transaction } from "../../db/transactions.js";
import { Cart, SearchContext } from "../../models/index.js";
import { evaluateCart, intersectDiet } from "../commerce/pricing.js";
import { canonicalFingerprint, lookupReceipt, storeReceipt } from "../commerce/receipts.js";

function contextError(status, code, message, recoveryAction, extra = {}) {
  return Object.assign(new Error(message), { status, code, recoveryAction, ...extra });
}

/**
 * Persist a pending restricted search context bound to the user and draft.
 */
export async function registerSearchContext({
  user,
  draftId,
  catalogueRevision,
  purpose = "order",
  restrictions,
  ttlSeconds,
}) {
  const [ctx] = await SearchContext.create([
    {
      userId: user._id,
      draftId,
      catalogueRevision,
      purpose,
      restrictions,
      status: purpose === "browse" ? "applied" : "pending",
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
    },
  ]);

  return ctx;
}

/**
 * Resolve an explicit context_id or an unambiguous pending context for the current draft.
 */
export async function resolvePendingContext(user, draftId, explicitContextId, session) {
  const now = new Date();

  if (explicitContextId) {
    const ctx = await SearchContext.findOne(
      { contextId: explicitContextId, userId: user._id },
      null,
      { session }
    );
    if (!ctx) {
      throw contextError(404, "CONTEXT_NOT_FOUND", "Search context not found", "Run a new search.");
    }
    if (ctx.expiresAt <= now || ctx.status === "abandoned" || ctx.draftId !== draftId) {
      throw contextError(409, "STALE_CONTEXT", "Search context has expired or belongs to another draft", "Run a new search.");
    }
    return ctx;
  }

  const pending = await SearchContext.find(
    { userId: user._id, draftId, status: "pending", expiresAt: { $gt: now } },
    null,
    { session }
  );

  if (pending.length === 0) {
    return null;
  }
  if (pending.length > 1) {
    throw contextError(
      409,
      "CLARIFICATION_REQUIRED",
      "Multiple conflicting pending search contexts exist",
      "Resolve or abandon a pending context with resolve_context or supply context_id."
    );
  }

  return pending[0];
}

/**
 * Explicitly apply or abandon a pending search context.
 */
export async function resolveContext(user, input, settings) {
  const fingerprint = canonicalFingerprint(input);
  const ttlMs = settings.operations.retry.write.reconciliation_ms;

  return transaction(async (session) => {
    if (input.operation_id) {
      const existing = await lookupReceipt(
        user._id,
        "resolve_context",
        input.operation_id,
        fingerprint,
        session
      );
      if (existing) {
        return existing.result;
      }
    }

    const cart = await Cart.findOne({ userId: user._id }, null, { session });
    if (!cart || cart.version !== input.expected_cart_version) {
      throw contextError(
        409,
        "CART_VERSION_CONFLICT",
        "Cart version mismatch",
        "Refresh the cart and retry.",
        { currentVersion: cart?.version ?? 0 }
      );
    }

    const ctx = await SearchContext.findOne(
      { contextId: input.context_id, userId: user._id },
      null,
      { session }
    );
    if (!ctx) {
      throw contextError(404, "CONTEXT_NOT_FOUND", "Search context not found", "Run a new search.");
    }

    if (input.decision === "apply") {
      cart.constraints.diet = intersectDiet(
        user.diet,
        intersectDiet(cart.constraints.diet ?? user.diet, ctx.restrictions.diet)
      );
      cart.constraints.allergens = [
        ...new Set([...(cart.constraints.allergens ?? []), ...ctx.restrictions.allergens]),
      ];
      if (ctx.restrictions.limits?.length) {
        cart.constraints.limits = ctx.restrictions.limits;
      }
      ctx.status = "applied";
    } else {
      ctx.status = "abandoned";
    }

    await ctx.save({ session });
    cart.activePreviewGeneration += 1;
    await cart.save({ session });

    const evaluated = await evaluateCart(user, cart, settings.operations.eta, session);
    const result = {
      context_id: ctx.contextId,
      status: ctx.status,
      cart: evaluated.cart,
    };

    if (input.operation_id) {
      await storeReceipt(
        {
          userId: user._id,
          operationType: "resolve_context",
          operationId: input.operation_id,
          fingerprint,
          status: "committed",
          resultingRevision: cart.version,
          result,
          ttlMs,
        },
        session
      );
    }

    return result;
  });
}
