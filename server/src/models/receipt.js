import { Schema, model } from "mongoose";
import { integerField, ownerField, textField } from "./shared.js";

const receiptSchema = new Schema(
  {
    userId: ownerField,
    operationType: textField,
    operationId: textField,
    fingerprint: textField,
    status: {
      type: String,
      enum: ["pending", "committed", "rejected", "unresolved"],
      required: true,
    },
    resultingRevision: integerField(),
    result: Schema.Types.Mixed,
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true }
);

receiptSchema.index({ userId: 1, operationType: 1, operationId: 1 }, { unique: true });

export const OperationReceipt = model("OperationReceipt", receiptSchema);
