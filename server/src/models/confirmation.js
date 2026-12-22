import { Schema, model } from "mongoose";
import { integerField, limitSchema, snapshotFields, textField } from "./shared.js";

const restrictionsSnapshotSchema = new Schema(
  {
    diet: { type: String, enum: ["veg", "jain", "eggetarian", "nonveg"], required: true },
    allergens: { type: [String], default: [] },
    limits: { type: [limitSchema], default: [] },
  },
  { _id: false }
);

const confirmationSchema = new Schema(
  {
    ...snapshotFields,
    confirmationId: { ...textField, unique: true },
    draftId: textField,
    previewGeneration: integerField(),
    channel: { type: String, enum: ["mcp", "genie"], required: true, default: "mcp" },
    catalogueRevision: textField,
    cartDigest: textField,
    profileVersion: integerField(),
    restrictionsDigest: textField,
    effectiveRestrictions: { type: restrictionsSnapshotSchema, required: true },
    maskedDestination: textField,
    etaMinutes: integerField(),
    prepMinutes: integerField(),
    travelMinutes: integerField(),
    requiresHighValueAck: { type: Boolean, required: true, default: false },
    stage: {
      type: String,
      enum: ["awaiting_approval", "awaiting_challenge"],
      required: true,
      default: "awaiting_approval",
    },
    pendingActionId: textField,
    challengeId: { type: String, trim: true },
    challengeExpiresAt: Date,
    expiresAt: { type: Date, required: true, expires: 0 },
    consumedAt: Date,
  },
  { timestamps: true }
);

confirmationSchema.index({ userId: 1, confirmationId: 1 });
confirmationSchema.index({ userId: 1, draftId: 1, previewGeneration: 1 });

export const Confirmation = model("Confirmation", confirmationSchema);
