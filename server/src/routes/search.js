import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";
import { intersectDiet } from "../services/commerce/pricing.js";
import { search } from "../services/commerce/search.js";

const text = z.string().trim().min(1).max(100);
const integer = z
  .string()
  .regex(/^\d{1,12}$/)
  .transform(Number);
const spice = integer.pipe(z.int().max(5));
const booleanFlag = z
  .enum(["true", "false", "1", "0"])
  .transform((value) => value === "true" || value === "1");

const commonQuerySchema = z.strictObject({
  q: text.optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  veg: booleanFlag.optional(),
  vegOnly: booleanFlag.optional(),
  veg_only: booleanFlag.optional(),
  allergens: z
    .string()
    .transform((value) => value.split(","))
    .pipe(z.array(text).max(50))
    .optional(),
  maxPrice: integer.optional(),
  maxEta: integer.optional(),
  minSpice: spice.optional(),
  maxSpice: spice.optional(),
});

const searchQuerySchema = commonQuerySchema.extend({
  cuisine: text.optional(),
  minRating: z
    .string()
    .regex(/^\d(\.\d+)?$/)
    .transform(Number)
    .pipe(z.number().max(5))
    .optional(),
  restaurantId: text.optional(),
});

/**
 * Create Express routes for searching restaurants, dishes, and restaurant menus.
 * @param {{ verify: (token: string) => Promise<string | null> }} tokenService
 * @param {{ route_factor: number, speed_kmh: number }} etaPolicy
 * @returns {import("express").Router}
 */
export function catalogueRoutes(tokenService, sessionService, allowedOrigin, etaPolicy, embedFn = null) {
  const router = Router();
  const requireAuth = authenticate(tokenService, sessionService, allowedOrigin);

  for (const mode of ["restaurants", "dishes", "menu"]) {
    const path = mode === "menu" ? "/restaurants/:id/menu" : `/${mode}`;

    router.get(path, requireAuth, async (req, res) => {
      const parsed =
        mode === "menu"
          ? { ...commonQuerySchema.parse(req.query), restaurantId: text.parse(req.params.id) }
          : searchQuerySchema.parse(req.query);
      const { veg, vegOnly, veg_only: vegOnlySnake, ...rest } = parsed;
      const vegRequested = Boolean(veg || vegOnly || vegOnlySnake);
      const input = {
        ...rest,
        ...(vegRequested ? { diet: intersectDiet(rest.diet ?? "veg", "veg") } : {}),
      };

      if ((input.minSpice ?? 0) > (input.maxSpice ?? 5)) {
        res.status(400).json({ error: "Invalid spice range" });
        return;
      }

      const result = await search(res.locals.user, input, mode, etaPolicy, { embedFn });
      if (!result) {
        res.status(404).json({ error: "Restaurant unavailable" });
        return;
      }

      res.json(result);
    });
  }

  return router;
}
