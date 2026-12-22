import { randomUUID } from "node:crypto";
import { Schema, model } from "mongoose";
import { integerField, limitSchema, ownerField, textField } from "./shared.js";

const cartItemSchema = new Schema(
  {
    dishId: textField,
    quantity: integerField(1, 100),
  },
  { _id: false }
);

const constraintsSchema = new Schema(
  {
    diet: { type: String, enum: ["veg", "jain", "eggetarian", "nonveg"] },
    allergens: { type: [String], default: [] },
    limits: { type: [limitSchema], default: [] },
  },
  { _id: false }
);

const cartSchema = new Schema(
  {
    userId: { ...ownerField, unique: true },
    draftId: { ...textField, default: () => randomUUID() },
    restaurantId: {
      type: String,
      trim: true,
      required() {
        return this.items.length > 0;
      },
    },
    items: { type: [cartItemSchema], default: [] },
    constraints: { type: constraintsSchema, default: () => ({ allergens: [], limits: [] }) },
    activePreviewGeneration: { ...integerField(), default: 0 },
    pendingRestrictionRefs: { type: [String], default: [] },
  },
  { timestamps: true, versionKey: "version", optimisticConcurrency: true }
);

export const Cart = model("Cart", cartSchema);
