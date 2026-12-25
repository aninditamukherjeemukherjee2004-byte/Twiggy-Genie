import { z } from "zod";

export const idText = z.string().trim().min(1).max(128);

export const moneyNumber = z
  .number()
  .finite()
  .min(0)
  .max(90071992547409)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6);

export const limitSchema = z
  .strictObject({
    amount: moneyNumber,
    comparison: z.enum(["lt", "lte"]),
    scope: z.enum(["order", "unit", "person"]),
    diners: z.int().positive().optional(),
  })
  .refine((l) => l.scope !== "person" || l.diners !== undefined);
