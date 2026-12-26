import { Order } from "../../models/index.js";
import { canonicalFingerprint, lookupReceipt, storeReceipt } from "./receipts.js";

const CANCELLABLE_STATUSES = new Set(["PLACED", "ACCEPTED", "PREPARING"]);

export function serializeOrder(order) {
  const delivery = order.deadlines?.find((entry) => entry.status === "DELIVERED");
  return {
    order_id: order.orderId,
    status: order.status,
    status_version: order.statusVersion,
    items: order.items.map((item) => ({
      dish_id: item.dishId,
      name: item.name,
      quantity: item.quantity,
      unit_price: item.unitPrice / 100,
      line_total: (item.unitPrice * item.quantity) / 100,
    })),
    charge_lines: [],
    total: order.total / 100,
    currency: "INR",
    placed_at: order.placedAt.toISOString(),
    eta_minutes: order.etaMinutes,
    ...(order.prepMinutes != null ? { prep_minutes: order.prepMinutes } : {}),
    ...(order.travelMinutes != null ? { travel_minutes: order.travelMinutes } : {}),
    ...(delivery && order.status !== "CANCELLED" ? { delivery_at: delivery.at.toISOString() } : {}),
    ...(order.nextTransitionAt ? { next_transition_at: order.nextTransitionAt.toISOString() } : {}),
    cancellable: CANCELLABLE_STATUSES.has(order.status),
  };
}

/**
 * Advance any due lifecycle transitions on an order using conditional statusVersion writes.
 * @param {object} orderDoc
 * @param {Date} [now]
 */
export async function advanceDueTransitions(orderDoc, now = new Date()) {
  let current = orderDoc;

  while (
    current &&
    current.status !== "CANCELLED" &&
    current.status !== "DELIVERED" &&
    current.nextTransitionAt &&
    current.nextTransitionAt <= now
  ) {
    const due = current.deadlines.filter(
      (entry) =>
        entry.at <= now && !current.history.some((recorded) => recorded.status === entry.status)
    );
    if (!due.length) {
      break;
    }

    const nextEntry = due[0];
    const remaining = current.deadlines.filter(
      (entry) =>
        entry.status !== nextEntry.status &&
        !current.history.some((recorded) => recorded.status === entry.status)
    );
    const nextTransitionAt = remaining[0]?.at;

    const update = {
      $set: { status: nextEntry.status },
      $inc: { statusVersion: 1 },
      $push: { history: { status: nextEntry.status, at: nextEntry.at } },
      ...(nextTransitionAt
        ? { $set: { status: nextEntry.status, nextTransitionAt } }
        : { $unset: { nextTransitionAt: "" } }),
    };

    const updated = await Order.findOneAndUpdate(
      { _id: current._id, statusVersion: current.statusVersion, status: current.status },
      update,
      { returnDocument: "after" }
    );

    if (!updated) {
      current = await Order.findById(current._id);
    } else {
      current = updated;
    }
  }

  return current;
}

/**
 * Fetch and catch up a single owner-scoped order.
 */
export async function trackOrder(user, orderId) {
  const order = await Order.findOne({ userId: user._id, orderId });
  if (!order) {
    throw Object.assign(new Error("Order not found"), {
      status: 404,
      code: "ORDER_NOT_FOUND",
      recoveryAction: "Verify the order ID.",
    });
  }

  const fresh = await advanceDueTransitions(order);
  return serializeOrder(fresh);
}

/**
 * List owner-scoped orders ordered newest first.
 */
export async function listOrders(user, limit = 25) {
  const orders = await Order.find({ userId: user._id }).sort({ createdAt: -1 }).limit(limit);
  const updated = await Promise.all(orders.map((order) => advanceDueTransitions(order)));
  return updated.map(serializeOrder);
}

/**
 * Cancel an order if it has not yet reached dispatch, resolving due transitions first.
 */
export async function cancelOrder(user, input, settings) {
  const fingerprint = canonicalFingerprint(input);
  const ttlMs = settings.operations.retry.write.reconciliation_ms;

  if (input.operation_id) {
    const existing = await lookupReceipt(user._id, "cancel_order", input.operation_id, fingerprint);
    if (existing) {
      return existing.result;
    }
  }

  const order = await Order.findOne({ userId: user._id, orderId: input.order_id });
  if (!order) {
    throw Object.assign(new Error("Order not found"), {
      status: 404,
      code: "ORDER_NOT_FOUND",
      recoveryAction: "Verify the order ID.",
    });
  }

  const now = new Date();
  const current = await advanceDueTransitions(order, now);

  if (current.status === "CANCELLED") {
    return serializeOrder(current);
  }

  if (!CANCELLABLE_STATUSES.has(current.status)) {
    throw Object.assign(new Error("Order can no longer be cancelled"), {
      status: 409,
      code: "ORDER_NOT_CANCELLABLE",
      recoveryAction: "Track the order; dispatch has already started.",
      currentVersion: current.statusVersion,
    });
  }

  if (
    input.expected_status_version !== undefined &&
    current.statusVersion !== input.expected_status_version
  ) {
    throw Object.assign(new Error("Order status changed. Reload and retry."), {
      status: 409,
      code: "ORDER_VERSION_CONFLICT",
      recoveryAction: "Fetch the latest order status and retry.",
      currentVersion: current.statusVersion,
    });
  }

  const cancelled = await Order.findOneAndUpdate(
    {
      _id: current._id,
      statusVersion: current.statusVersion,
      status: { $in: [...CANCELLABLE_STATUSES] },
    },
    {
      $set: { status: "CANCELLED" },
      $unset: { nextTransitionAt: "" },
      $inc: { statusVersion: 1 },
      $push: { history: { status: "CANCELLED", at: now } },
    },
    { returnDocument: "after" }
  );

  if (!cancelled) {
    const latest = await Order.findById(current._id);
    if (latest?.status === "CANCELLED") {
      return serializeOrder(latest);
    }
    throw Object.assign(new Error("Order status changed concurrently"), {
      status: 409,
      code: "ORDER_NOT_CANCELLABLE",
      recoveryAction: "Refresh order status.",
      currentVersion: latest?.statusVersion,
    });
  }

  const result = serializeOrder(cancelled);
  if (input.operation_id) {
    await storeReceipt({
      userId: user._id,
      operationType: "cancel_order",
      operationId: input.operation_id,
      fingerprint,
      status: "committed",
      resultingRevision: cancelled.statusVersion,
      result,
      ttlMs,
    });
  }

  return result;
}
