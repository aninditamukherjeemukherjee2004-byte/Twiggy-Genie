import { randomUUID } from "node:crypto";
import { Schema, model } from "mongoose";
import { integerField, ownerField, textField } from "./shared.js";

const streamEventSchema = new Schema(
  {
    sequence: integerField(),
    eventType: textField,
    aggregateRevision: {
      type: Number,
      min: 0,
      validate: (value) => value === undefined || Number.isSafeInteger(value),
    },
    payload: Schema.Types.Mixed,
    at: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false }
);

const turnRecordSchema = new Schema(
  {
    turnId: textField,
    turnVersion: integerField(),
    role: { type: String, enum: ["user", "decision"], required: true },
    message: { type: String, trim: true },
    events: { type: [streamEventSchema], default: [] },
    completedAt: Date,
  },
  { _id: false }
);

const pendingActionSchema = new Schema(
  {
    pendingActionId: textField,
    type: { type: String, enum: ["approval", "challenge", "clarification"], required: true },
    confirmationId: { type: String, trim: true },
    challengeId: { type: String, trim: true },
    swapSource: String,
    swapVersion: Number,
    swapChoices: { type: [String], default: undefined },
    amount: Number,
    expiresAt: Date,
  },
  { _id: false }
);

const conversationSchema = new Schema(
  {
    conversationId: { ...textField, unique: true, default: () => randomUUID() },
    userId: ownerField,
    turnVersion: { ...integerField(), default: 0 },
    pendingAction: { type: pendingActionSchema, default: null },
    selectedEntityIds: { type: [String], default: [] },
    turns: { type: [turnRecordSchema], default: [] },
  },
  { timestamps: true }
);

conversationSchema.index({ userId: 1, conversationId: 1 }, { unique: true });

export const Conversation = model("Conversation", conversationSchema);
