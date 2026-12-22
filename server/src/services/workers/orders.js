import { Order } from "../../models/index.js";
import { advanceDueTransitions } from "../commerce/lifecycle.js";

/**
 * Sweep all active orders whose next transition deadline has passed.
 * @param {Date} [now]
 * @returns {Promise<number>}
 */
export async function sweepDueOrders(now = new Date()) {
  const due = await Order.find({
    status: { $in: ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"] },
    nextTransitionAt: { $lte: now },
  }).limit(100);

  for (const order of due) {
    await advanceDueTransitions(order, now);
  }

  return due.length;
}

/**
 * Start the background order lifecycle worker.
 * @param {number} [intervalMs]
 * @returns {{ stop: () => void }}
 */
export function startOrderWorker(intervalMs = 5000) {
  const timer = setInterval(() => {
    sweepDueOrders().catch(() => {});
  }, intervalMs);
  timer.unref();

  return {
    stop() {
      clearInterval(timer);
    },
  };
}
