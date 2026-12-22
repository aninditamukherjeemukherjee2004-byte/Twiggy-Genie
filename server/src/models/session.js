import { Schema, model } from "mongoose";
import { integerField, ownerField, textField } from "./shared.js";

const sessionSchema = new Schema(
  {
    tokenHash: { ...textField, unique: true },
    userId: ownerField,
    authVersion: integerField(),
    expiresAt: { type: Date, required: true, expires: 0 },
    revokedAt: Date,
  },
  { timestamps: true }
);

sessionSchema.index({ userId: 1, revokedAt: 1 });

export const Session = model("Session", sessionSchema);
