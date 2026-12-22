import { Schema, model } from "mongoose";
import { addressSchema, integerField, textField } from "./shared.js";

const dietField = { ...textField, enum: ["veg", "jain", "eggetarian", "nonveg"] };

const userSchema = new Schema(
  {
    evaluation: { type: Boolean, default: false },
    email: {
      type: String,
      lowercase: true,
      trim: true,
      required() {
        return !this.evaluation;
      },
    },
    passwordHash: {
      type: String,
      select: false,
      required() {
        return !this.evaluation;
      },
    },
    address: { type: addressSchema, required: true },
    diet: dietField,
    allergens: [String],
    budgetPaise: integerField(),
    profileVersion: { ...integerField(), default: 0 },
    authVersion: { ...integerField(), default: 0 },
  },
  { timestamps: true }
);

userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: "string" } } }
);

export const User = model("User", userSchema);
