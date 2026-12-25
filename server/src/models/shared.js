import { Schema } from "mongoose";

export const textField = { type: String, required: true, trim: true };

export const integerField = (min = 0, max = Number.MAX_SAFE_INTEGER) => ({
  type: Number,
  required: true,
  min,
  max,
  validate: Number.isSafeInteger,
});

export const ownerField = { type: Schema.Types.ObjectId, ref: "User", required: true };

export const addressSchema = new Schema(
  {
    line: textField,
    city: textField,
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
    locationQuality: { type: String, enum: ["verified", "estimated"], default: "estimated" },
    locationReference: { type: String, trim: true },
  },
  { _id: false }
);

const snapshotLineSchema = new Schema(
  {
    dishId: textField,
    name: textField,
    quantity: integerField(1, 100),
    unitPrice: integerField(1),
  },
  { _id: false }
);

export const limitSchema = new Schema(
  {
    amountPaise: integerField(),
    comparison: { type: String, enum: ["lt", "lte"], required: true },
    scope: { type: String, enum: ["order", "unit", "person"], required: true },
    diners: {
      type: Number,
      required() {
        return this.scope === "person";
      },
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
      validate: Number.isSafeInteger,
    },
  },
  { _id: false }
);

export const snapshotFields = {
  userId: ownerField,
  restaurantId: textField,
  cartVersion: integerField(),
  total: integerField(),
  address: { type: addressSchema, required: true },
  items: {
    type: [snapshotLineSchema],
    required: true,
    validate: (items) => items.length > 0,
  },
};
