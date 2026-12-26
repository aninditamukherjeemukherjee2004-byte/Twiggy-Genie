import { randomUUID } from "node:crypto";
import { Schema, model } from "mongoose";
import { integerField, snapshotFields, textField } from "./shared.js";

const orderStatusField = {
  ...textField,
  enum: ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"],
};

const historyEntrySchema = new Schema(
  {
    status: orderStatusField,
    at: { type: Date, required: true },
  },
  { _id: false }
);

const deadlineEntrySchema = new Schema(
  {
    status: orderStatusField,
    at: { type: Date, required: true },
  },
  { _id: false }
);

const orderSchema = new Schema(
  {
    ...snapshotFields,
    orderId: { ...textField, unique: true, default: () => randomUUID() },
    confirmationId: { ...textField, unique: true },
    catalogueRevision: textField,
    status: { ...orderStatusField, default: "PLACED" },
    statusVersion: { ...integerField(), default: 0 },
    etaMinutes: integerField(),
    prepMinutes: { type: Number, min: 0 },
    travelMinutes: { type: Number, min: 0 },
    placedAt: { type: Date, required: true, default: () => new Date() },
    history: {
      type: [historyEntrySchema],
      default: () => [{ status: "PLACED", at: new Date() }],
    },
    deadlines: { type: [deadlineEntrySchema], default: [] },
    nextTransitionAt: Date,
  },
  { timestamps: true, optimisticConcurrency: true }
);

orderSchema.index({ userId: 1, createdAt: -1 });
orderSchema.index({ status: 1, nextTransitionAt: 1 });

export const Order = model("Order", orderSchema);
