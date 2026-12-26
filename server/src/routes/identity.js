import argon2 from "argon2";
import { Router } from "express";
import { z } from "zod";
import { transaction } from "../db/transactions.js";
import { authenticate } from "../middleware/auth.js";
import { Cart, Confirmation, SearchContext, User } from "../models/index.js";
import { resolveCityCenter, resolveUserAddress } from "../services/auth/location.js";
import { SESSION_COOKIE } from "../services/auth/session.js";

const MAX_RUPEES = 90071992547409;
const DUMMY_ARGON2_HASH =
  "$argon2id$v=19$m=65536,t=3,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const nonEmptyText = z.string().trim().min(1).max(300);

const budgetSchema = z
  .number()
  .finite()
  .min(0)
  .max(MAX_RUPEES)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    message: "Budget supports at most two decimal places",
  });

function rupeesToPaise(value) {
  return Math.round(value * 100);
}

const profileFieldsSchema = z.strictObject({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z
    .array(z.string().trim().min(1).max(64).toLowerCase())
    .max(50)
    .transform((labels) => [...new Set(labels)]),
  budget: budgetSchema,
});

const evalProfileSchema = profileFieldsSchema.extend({
  city: nonEmptyText,
});

const credentialsSchema = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(12).max(256),
});

const signupSchema = evalProfileSchema.extend({
  ...credentialsSchema.shape,
  address: nonEmptyText.optional(),
  location_reference: nonEmptyText.optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

const profileUpdateSchema = profileFieldsSchema.extend({
  city: nonEmptyText,
  address: nonEmptyText,
  location_reference: nonEmptyText,
  expected_profile_version: z.int().nonnegative(),
});

function serializeProfile(user) {
  const { diet, allergens, budgetPaise, address, profileVersion } = user;
  return {
    diet,
    allergens,
    budget: budgetPaise / 100,
    city: address.city,
    profile_version: profileVersion,
    location_quality: address.locationQuality ?? "estimated",
    ...(address.line ? { address: address.line } : {}),
    ...(address.locationReference ? { location_reference: address.locationReference } : {}),
  };
}

/**
 * Create Express routes for authentication, evaluation tokens, and user profiles.
 * @param {{ issue: (subject: string, authVersion?: number) => Promise<string>, verify: (token: string) => Promise<{ subject: string, authVersion?: number } | null> }} tokenService
 * @param {{ issue: (user: object) => Promise<{ token: string, expiresAt: Date }>, verify: (token: string) => Promise<{ userId: object, authVersion: number } | null>, revoke: (token: string) => Promise<void>, cookieOptions: (expires?: Date) => object }} sessionService
 * @param {string} allowedOrigin
 * @returns {import("express").Router}
 */
export function identityRoutes(tokenService, sessionService, allowedOrigin) {
  const router = Router();
  const requireAuth = authenticate(tokenService, sessionService, allowedOrigin);

  router.post("/eval/token", async (req, res) => {
    const { city, budget, ...fields } = evalProfileSchema.parse(req.body);
    const address = await resolveCityCenter(city);
    const user = await User.create({
      ...fields,
      budgetPaise: rupeesToPaise(budget),
      address,
      evaluation: true,
    });

    res.json({ token: await tokenService.issue(user.id, user.authVersion) });
  });

  router.post("/auth/signup", async (req, res) => {
    const { password, budget, city, address, location_reference, lat, lng, ...fields } =
      signupSchema.parse(req.body);

    const resolvedAddress = await resolveUserAddress({
      city,
      address,
      location_reference,
      lat,
      lng,
    });
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

    try {
      const user = await User.create({
        ...fields,
        budgetPaise: rupeesToPaise(budget),
        address: resolvedAddress,
        passwordHash,
      });

      const session = await sessionService.issue(user);
      res
        .cookie(SESSION_COOKIE, session.token, sessionService.cookieOptions(session.expiresAt))
        .status(201)
        .json({ profile: serializeProfile(user) });
    } catch (err) {
      if (!(err instanceof Error && "code" in err && err.code === 11000)) {
        throw err;
      }

      res.status(409).json({
        code: "CONFLICT",
        safe_message: "Account already exists",
        retryable: false,
        request_id: res.locals.requestId,
        recovery_action: "Sign in with the existing account or use a different email.",
      });
    }
  });

  router.post("/auth/login", async (req, res) => {
    const { email, password } = credentialsSchema.parse(req.body);
    const user = await User.findOne({ email, evaluation: false }).select("+passwordHash");
    const valid = await argon2.verify(user?.passwordHash ?? DUMMY_ARGON2_HASH, password).catch(() => false);

    if (!user || !valid) {
      res.status(401).json({
        code: "UNAUTHORIZED",
        safe_message: "Invalid credentials",
        retryable: false,
        request_id: res.locals.requestId,
        recovery_action: "Check email and password and try again.",
      });
      return;
    }

    const session = await sessionService.issue(user);
    res
      .cookie(SESSION_COOKIE, session.token, sessionService.cookieOptions(session.expiresAt))
      .json({ profile: serializeProfile(user) });
  });

  router.post("/auth/logout", requireAuth, async (_req, res) => {
    if (res.locals.sessionToken) {
      await sessionService.revoke(res.locals.sessionToken);
    }

    res.clearCookie(SESSION_COOKIE, sessionService.cookieOptions()).status(204).end();
  });

  router.get("/profile", requireAuth, (_req, res) => {
    res.json(serializeProfile(res.locals.user));
  });

  router.put("/profile", requireAuth, async (req, res) => {
    const {
      diet,
      allergens,
      budget,
      city,
      address,
      location_reference,
      expected_profile_version,
    } = profileUpdateSchema.parse(req.body);

    const current = res.locals.user;
    const preserveCoords =
      current.address.locationQuality === "verified" &&
      current.address.city.toLowerCase() === city.trim().toLowerCase() &&
      current.address.locationReference === location_reference;

    const resolvedAddress = await resolveUserAddress({
      city,
      address,
      location_reference,
      ...(preserveCoords ? { lat: current.address.lat, lng: current.address.lng } : {}),
    });

    const result = await transaction(async (session) => {
      const updated = await User.findOneAndUpdate(
        { _id: current._id, profileVersion: expected_profile_version },
        {
          $set: {
            diet,
            allergens,
            budgetPaise: rupeesToPaise(budget),
            address: resolvedAddress,
          },
          $inc: { profileVersion: 1 },
        },
        { session, returnDocument: "after", runValidators: true }
      );

      if (!updated) {
        const latest = await User.findById(current._id, null, { session });
        return { conflict: true, currentVersion: latest?.profileVersion };
      }

      await Confirmation.deleteMany({ userId: current._id, consumedAt: null }, { session });
      await SearchContext.updateMany(
        { userId: current._id, status: "pending" },
        { $set: { status: "abandoned" } },
        { session }
      );
      await Cart.updateOne(
        { userId: current._id },
        {
          $unset: { "constraints.diet": "" },
          $set: { "constraints.allergens": [], "constraints.limits": [] },
          $inc: { version: 1 },
        },
        { session }
      );

      return { conflict: false, user: updated };
    });

    if (result.conflict) {
      res.status(409).json({
        code: "PROFILE_VERSION_CONFLICT",
        safe_message: "Profile changed. Reload and retry.",
        retryable: false,
        request_id: res.locals.requestId,
        recovery_action: "Fetch the latest profile version and resubmit.",
        ...(typeof result.currentVersion === "number"
          ? { current_version: result.currentVersion }
          : {}),
      });
      return;
    }

    res.json(serializeProfile(result.user));
  });

  return router;
}
