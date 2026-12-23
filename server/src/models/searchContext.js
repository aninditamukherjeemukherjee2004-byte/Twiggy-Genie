import { randomUUID } from "node:crypto";
import { Schema, model } from "mongoose";
import { limitSchema, ownerField, textField } from "./shared.js";

const contextRestrictionsSchema = new Schema(
  {
    diet: { type: String, enum: ["veg", "jain", "eggetarian", "nonveg"], required: true },
    allergens: { type: [String], default: [] },
    limits: { type: [limitSchema], default: [] },
  },
  { _id: false }
);

const searchContextSchema = new Schema(
  {
    contextId: { ...textField, unique: true, default: () => randomUUID() },
    userId: ownerField,
    draftId: textField,
    catalogueRevision: textField,
    purpose: { type: String, enum: ["browse", "order"], required: true, default: "order" },
    restrictions: { type: contextRestrictionsSchema, required: true },
    status: {
      type: String,
      enum: ["pending", "applied", "abandoned"],
      required: true,
      default: "pending",
    },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true }
);

searchContextSchema.index({ userId: 1, draftId: 1, status: 1 });

export const SearchContext = model("SearchContext", searchContextSchema);
