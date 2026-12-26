import { randomUUID } from "node:crypto";
import { needsSecondApproval } from "../../config/index.js";
import { transaction } from "../../db/transactions.js";
import { Cart, Confirmation, Order, User } from "../../models/index.js";
import { serializeOrder } from "./lifecycle.js";
import { computeCartDigest, evaluateCart } from "./pricing.js";
import { canonicalFingerprint, lookupReceipt, storeReceipt } from "./receipts.js";

function domainError(status, code, message, recoveryAction, extra = {}) {
  return Object.assign(new Error(message), { status, code, recoveryAction, ...extra });
}

// The kitchen starts immediately upon acceptance, with no extra handoff delay.
export function buildDeadlines(placedAt, { prepMinutes, travelMinutes }) {
  const acceptedAt = placedAt.getTime() + 5_000;
  const dispatchAt = acceptedAt + Math.round(prepMinutes * 60_000);
  return [
    { status: "ACCEPTED", at: new Date(acceptedAt) },
    { status: "PREPARING", at: new Date(acceptedAt) },
    { status: "OUT_FOR_DELIVERY", at: new Date(dispatchAt) },
    { status: "DELIVERED", at: new Date(dispatchAt + travelMinutes * 60_000) },
  ];
}

function serializeChallenge(confirmation) {
  const total = confirmation.total / 100;
  return {
    code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
    challenge_id: confirmation.challengeId,
    amount: total,
    expires_at: confirmation.challengeExpiresAt.toISOString(),
    next_action: `Ooh, quick heads-up! Your order total is ₹${total}, which is over ₹2,000. Are you sure you'd like to place it? Please confirm again and resubmit place_order with challenge_response.`,
  };
}

/**
 * Atomically validate and place an order from a single-use preview confirmation.
 */
export async function placeOrder(user, input, settings, channel = "mcp") {
  const fingerprint = canonicalFingerprint({ ...input, channel });
  const ttlMs = settings.operations.retry.write.reconciliation_ms;

  return transaction(async (session) => {
    if (input.operation_id) {
      const existing = await lookupReceipt(
        user._id,
        "place_order",
        input.operation_id,
        fingerprint,
        session
      );
      if (existing) {
        return existing.result;
      }
    }

    const confirmation = await Confirmation.findOne(
      { confirmationId: input.confirmation_id, userId: user._id },
      null,
      { session }
    );
    if (!confirmation) {
      throw domainError(
        404,
        "CONFIRMATION_NOT_FOUND",
        "Confirmation not found or expired",
        "Generate a new order preview."
      );
    }

    if (confirmation.channel !== channel) {
      throw domainError(
        403,
        "CHANNEL_MISMATCH",
        "Confirmation cannot be used on this channel",
        "Preview and place using the same channel."
      );
    }

    if (confirmation.consumedAt) {
      throw domainError(
        409,
        "ALREADY_PLACED",
        "Confirmation has already been used to place an order",
        "Check order history for the committed order."
      );
    }

    const now = new Date();
    if (confirmation.expiresAt <= now) {
      throw domainError(
        409,
        "PREVIEW_EXPIRED",
        "Order preview has expired",
        "Generate a new order preview."
      );
    }

    const freshUser = await User.findById(user._id, null, { session });
    const cart = await Cart.findOne({ userId: user._id }, null, { session });
    if (
      !freshUser ||
      !cart ||
      freshUser.profileVersion !== confirmation.profileVersion ||
      cart.version !== confirmation.cartVersion ||
      cart.activePreviewGeneration !== confirmation.previewGeneration
    ) {
      throw domainError(
        409,
        "STALE_PREVIEW",
        "Cart or profile changed after preview",
        "Refresh your cart and generate a new preview."
      );
    }

    const evaluated = await evaluateCart(freshUser, cart, settings.operations.eta, session);
    const currentDigest = computeCartDigest(
      cart.restaurantId,
      evaluated.snapshotItems,
      evaluated.totalPaise
    );

    if (
      !evaluated.cart.can_preview ||
      evaluated.catalogueRevision !== confirmation.catalogueRevision ||
      currentDigest !== confirmation.cartDigest
    ) {
      throw domainError(
        409,
        "STALE_PREVIEW",
        evaluated.cart.blocking_reasons[0] ??
          "Catalogue availability or pricing changed after preview",
        "Refresh your cart and generate a new preview."
      );
    }

    const highValue =
      confirmation.requiresHighValueAck || needsSecondApproval(confirmation.total, settings);
    if (highValue) {
      if (!input.challenge_response) {
        if (
          confirmation.stage !== "awaiting_challenge" ||
          !confirmation.challengeId ||
          !confirmation.challengeExpiresAt ||
          confirmation.challengeExpiresAt <= now
        ) {
          confirmation.stage = "awaiting_challenge";
          confirmation.challengeId = randomUUID();
          confirmation.challengeExpiresAt = new Date(
            now.getTime() + settings.operations.auth.preview_ttl_seconds * 1000
          );
          await confirmation.save({ session });
        }
        return serializeChallenge(confirmation);
      }

      if (
        confirmation.stage !== "awaiting_challenge" ||
        confirmation.challengeId !== input.challenge_response.challenge_id ||
        input.challenge_response.choice !== "accept" ||
        !confirmation.challengeExpiresAt ||
        confirmation.challengeExpiresAt <= now
      ) {
        throw domainError(
          409,
          "INVALID_CHALLENGE",
          "High-value confirmation challenge is invalid or expired",
          "Request a fresh challenge and confirm again."
        );
      }
    } else if (input.challenge_response) {
      throw domainError(
        400,
        "UNEXPECTED_CHALLENGE_RESPONSE",
        "High-value challenge response is not required for this order",
        "Submit place_order without challenge_response."
      );
    }

    const consumed = await Confirmation.findOneAndUpdate(
      { _id: confirmation._id, consumedAt: null },
      { $set: { consumedAt: now } },
      { session, returnDocument: "after" }
    );
    if (!consumed) {
      throw domainError(
        409,
        "ALREADY_PLACED",
        "Confirmation has already been used",
        "Check order history for the committed order."
      );
    }

    const deadlines = buildDeadlines(now, {
      prepMinutes: evaluated.exactPrepMinutes,
      travelMinutes: evaluated.etaBreakdown.travelMinutes,
    });
    const [order] = await Order.create(
      [
        {
          orderId: randomUUID(),
          userId: freshUser._id,
          restaurantId: confirmation.restaurantId,
          cartVersion: confirmation.cartVersion,
          total: confirmation.total,
          address: confirmation.address,
          items: confirmation.items,
          confirmationId: confirmation.confirmationId,
          catalogueRevision: confirmation.catalogueRevision,
          status: "PLACED",
          statusVersion: 0,
          ...evaluated.etaBreakdown,
          placedAt: now,
          history: [{ status: "PLACED", at: now }],
          deadlines,
          nextTransitionAt: deadlines[0].at,
        },
      ],
      { session }
    );

    cart.items = [];
    cart.restaurantId = undefined;
    cart.constraints = { allergens: [], limits: [] };
    cart.draftId = randomUUID();
    cart.activePreviewGeneration = 0;
    await cart.save({ session });

    const orderDto = serializeOrder(order);

    if (input.operation_id) {
      await storeReceipt(
        {
          userId: freshUser._id,
          operationType: "place_order",
          operationId: input.operation_id,
          fingerprint,
          status: "committed",
          resultingRevision: order.statusVersion,
          result: orderDto,
          ttlMs,
        },
        session
      );
    }

    return orderDto;
  });
}
