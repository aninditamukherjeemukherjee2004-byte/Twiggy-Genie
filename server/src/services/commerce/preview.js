import { createHash, randomUUID } from "node:crypto";
import { needsSecondApproval } from "../../config/index.js";
import { transaction } from "../../db/transactions.js";
import { Cart, Confirmation, User } from "../../models/index.js";
import { computeCartDigest, evaluateCart, serializeLimits } from "./pricing.js";
import { canonicalFingerprint, lookupReceipt, storeReceipt } from "./receipts.js";

function domainError(status, code, message, recoveryAction, extra = {}) {
  return Object.assign(new Error(message), { status, code, recoveryAction, ...extra });
}

export function serializePreview(confirmation, cartDto) {
  return {
    confirmation_id: confirmation.confirmationId,
    cart: cartDto,
    masked_destination: confirmation.maskedDestination,
    eta_minutes: confirmation.etaMinutes,
    prep_minutes: confirmation.prepMinutes,
    travel_minutes: confirmation.travelMinutes,
    effective_restrictions: {
      diet: confirmation.effectiveRestrictions.diet,
      allergens: confirmation.effectiveRestrictions.allergens,
      limits: serializeLimits(confirmation.effectiveRestrictions.limits),
    },
    expires_at: confirmation.expiresAt.toISOString(),
    requires_high_value_ack: confirmation.requiresHighValueAck,
    stage: confirmation.stage,
    pending_action_id: confirmation.pendingActionId,
  };
}

/**
 * Create a single-use, expiring order preview bound to the current cart, profile, and catalogue.
 */
export async function previewOrder(user, input, settings, channel = "mcp") {
  const fingerprint = canonicalFingerprint({ ...input, channel });
  const ttlMs = settings.operations.retry.write.reconciliation_ms;

  return transaction(async (session) => {
    if (input.operation_id) {
      const existing = await lookupReceipt(
        user._id,
        "preview_order",
        input.operation_id,
        fingerprint,
        session
      );
      if (existing) {
        return existing.result;
      }
    }

    const freshUser = await User.findById(user._id, null, { session });
    const cart = await Cart.findOne({ userId: user._id }, null, { session });
    if (!cart) {
      throw domainError(422, "CART_EMPTY", "Cart is empty", "Add an eligible dish before previewing.");
    }

    if (input.expected_cart_version !== undefined && cart.version !== input.expected_cart_version) {
      throw domainError(
        409,
        "CART_VERSION_CONFLICT",
        "Cart has changed. Refresh and retry.",
        "Fetch the latest cart version and preview again.",
        { currentVersion: cart.version }
      );
    }

    const evaluated = await evaluateCart(freshUser, cart, settings.operations.eta, session);
    if (!evaluated.cart.can_preview) {
      throw domainError(
        422,
        "CART_CANNOT_PREVIEW",
        evaluated.cart.blocking_reasons[0] ?? "Cart cannot be previewed",
        "Resolve blocking reasons or add items before previewing."
      );
    }

    cart.activePreviewGeneration += 1;
    await cart.save({ session });

    const cartDigest = computeCartDigest(
      cart.restaurantId,
      evaluated.snapshotItems,
      evaluated.totalPaise
    );
    const restrictionsDigest = createHash("sha256")
      .update(JSON.stringify(evaluated.restrictions))
      .digest("hex");

    const expiresAt = new Date(Date.now() + settings.operations.auth.preview_ttl_seconds * 1000);
    const requiresHighValueAck = needsSecondApproval(evaluated.totalPaise, settings);
    const maskedDestination = `${freshUser.address.city} (${freshUser.address.locationQuality ?? "estimated"})`;

    const [confirmation] = await Confirmation.create(
      [
        {
          userId: freshUser._id,
          restaurantId: cart.restaurantId,
          cartVersion: cart.version,
          total: evaluated.totalPaise,
          address: freshUser.address,
          items: evaluated.snapshotItems,
          confirmationId: randomUUID(),
          draftId: cart.draftId,
          previewGeneration: cart.activePreviewGeneration,
          channel,
          catalogueRevision: evaluated.catalogueRevision,
          cartDigest,
          profileVersion: freshUser.profileVersion,
          restrictionsDigest,
          effectiveRestrictions: evaluated.restrictions,
          maskedDestination,
          etaMinutes: evaluated.etaBreakdown.etaMinutes,
          prepMinutes: evaluated.etaBreakdown.prepMinutes,
          travelMinutes: evaluated.etaBreakdown.travelMinutes,
          requiresHighValueAck,
          stage: "awaiting_approval",
          pendingActionId: randomUUID(),
          expiresAt,
        },
      ],
      { session }
    );

    const previewDto = serializePreview(confirmation, {
      ...evaluated.cart,
      cart_version: cart.version,
    });

    if (input.operation_id) {
      await storeReceipt(
        {
          userId: freshUser._id,
          operationType: "preview_order",
          operationId: input.operation_id,
          fingerprint,
          status: "committed",
          resultingRevision: cart.version,
          result: previewDto,
          ttlMs,
        },
        session
      );
    }

    return previewDto;
  });
}
