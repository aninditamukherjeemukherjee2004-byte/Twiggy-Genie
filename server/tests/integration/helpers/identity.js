import { expect } from "vitest";
import { Cart, Confirmation, User } from "../../../src/models/index.js";
import { createTokenService } from "../../../src/services/auth/tokens.js";

/**
 * Run integration assertions for evaluation tokens, signup, login, logout,
 * CSRF checks, profile updates, and cross-user isolation.
 * @param {string} baseUrl
 * @param {object} settings
 * @returns {Promise<void>}
 */
export async function checkIdentity(baseUrl, settings) {
  async function callApi(path, status, data, { token, cookie, origin, method } = {}) {
    const httpMethod = method ?? (data !== undefined ? (path === "profile" ? "PUT" : "POST") : "GET");
    const res = await fetch(`${baseUrl}/api/${path}`, {
      method: httpMethod,
      headers: {
        ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(origin ? { Origin: origin } : {}),
      },
      body: data !== undefined ? JSON.stringify(data) : undefined,
    });

    expect(res.status, `${httpMethod} ${path}`).toBe(status);
    if (status === 204) {
      return { res, body: null };
    }

    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("passwordHash");
    return { res, body };
  }

  const profile = { diet: "veg", city: "Pune", allergens: ["Peanut"], budget: 400 };
  const { body: tokenA } = await callApi("eval/token", 200, profile);
  const { body: tokenB } = await callApi("eval/token", 200, profile);
  expect(Object.keys(tokenA)).toEqual(["token"]);

  const { body: first } = await callApi("profile", 200, undefined, { token: tokenA.token });
  const { body: second } = await callApi("profile", 200, undefined, { token: tokenB.token });
  expect(first.city).toBe("Pune");
  expect(first.location_quality).toBe("estimated");
  expect(first.profile_version).toBe(0);
  expect(second.profile_version).toBe(0);

  await callApi("profile", 401);
  await callApi("profile", 401, undefined, { token: `${tokenA.token}x` });

  const expiredToken = await createTokenService({
    ...settings,
    operations: {
      ...settings.operations,
      auth: { ...settings.operations.auth, token_ttl_seconds: -5 },
    },
  }).issue("000000000000000000000001");
  await callApi("profile", 401, undefined, { token: expiredToken });

  const wrongAudienceToken = await createTokenService({
    ...settings,
    operations: {
      ...settings.operations,
      auth: { ...settings.operations.auth, audience: "other-audience" },
    },
  }).issue("000000000000000000000001");
  await callApi("profile", 401, undefined, { token: wrongAudienceToken });

  await callApi("eval/token", 400, { ...profile, budget: -1 });
  const { body: unresolved } = await callApi("eval/token", 422, { ...profile, city: "unknown" });
  expect(unresolved.code).toBe("LOCATION_UNRESOLVED");

  await callApi("profile", 400, { budget: 2.555 }, { token: tokenA.token });

  const evalUserId = JSON.parse(
    Buffer.from(tokenA.token.split(".")[1], "base64url").toString("utf8")
  ).sub;
  const evalUser = await User.findById(evalUserId);
  await Cart.create({ userId: evalUser._id });
  await Confirmation.create({
    userId: evalUser._id,
    restaurantId: "R001",
    cartVersion: 0,
    total: 30000,
    address: { line: "City centre", city: "Pune", lat: 18.5, lng: 73.8 },
    items: [{ dishId: "D0001", name: "Sample Dish", quantity: 1, unitPrice: 30000 }],
    confirmationId: "conf-eval-1",
    draftId: "draft-eval-1",
    previewGeneration: 1,
    channel: "mcp",
    catalogueRevision: "rev-1",
    cartDigest: "digest-1",
    profileVersion: 0,
    restrictionsDigest: "rest-1",
    effectiveRestrictions: { diet: "veg", allergens: [], limits: [] },
    maskedDestination: "Pune (estimated)",
    etaMinutes: 25,
    prepMinutes: 15,
    travelMinutes: 10,
    requiresHighValueAck: false,
    stage: "awaiting_approval",
    pendingActionId: "act-eval-1",
    expiresAt: new Date(Date.now() + 60_000),
  });

  const updatePayload = {
    diet: "jain",
    allergens: ["Peanut"],
    budget: 150.5,
    city: "Delhi",
    address: "Test address",
    location_reference: "pin:delhi-1",
    expected_profile_version: 0,
  };

  await callApi("profile", 200, updatePayload, { token: tokenA.token });

  const { body: conflictBody } = await callApi("profile", 409, updatePayload, { token: tokenA.token });
  expect(conflictBody.code).toBe("PROFILE_VERSION_CONFLICT");
  expect(conflictBody.current_version).toBe(1);

  const { body: updatedFirst } = await callApi("profile", 200, undefined, { token: tokenA.token });
  expect(updatedFirst).toMatchObject({
    city: "Delhi",
    address: "Test address",
    location_reference: "pin:delhi-1",
    budget: 150.5,
    diet: "jain",
    allergens: ["peanut"],
    profile_version: 1,
  });

  expect((await Cart.findOne({ userId: evalUser._id })).version).toBe(1);
  expect(await Confirmation.findOne({ confirmationId: "conf-eval-1" })).toBeNull();
  expect((await callApi("profile", 200, undefined, { token: tokenB.token })).body).toEqual(second);

  const login = { email: "Test@example.com", password: "test-only-long-password" };
  const registration = {
    ...profile,
    ...login,
    address: "123 MG Road",
    location_reference: "pin:pune-1",
    lat: 18.52,
    lng: 73.85,
  };
  const { res: signupRes, body: account } = await callApi("auth/signup", 201, registration);
  expect(account.token).toBeUndefined();
  expect(account.profile.location_quality).toBe("verified");
  const signupCookie = signupRes.headers.get("set-cookie")?.split(";")[0];
  expect(signupCookie).toMatch(/^twiggy_session=/);

  await callApi("auth/signup", 409, { ...registration, email: "test@example.com" });
  await callApi("auth/login", 401, { ...login, password: "incorrect-password" });

  const { res: loginRes, body: signed } = await callApi("auth/login", 200, login);
  const sessionCookie = loginRes.headers.get("set-cookie")?.split(";")[0];
  expect(sessionCookie).toMatch(/^twiggy_session=/);
  expect(
    (await callApi("profile", 200, undefined, { cookie: sessionCookie })).body
  ).toEqual(signed.profile);

  await callApi(
    "profile",
    403,
    { ...updatePayload, expected_profile_version: 0 },
    { cookie: sessionCookie, origin: "https://evil.example" }
  );

  await callApi("auth/logout", 204, undefined, {
    cookie: sessionCookie,
    origin: settings.CLIENT_ORIGIN,
    method: "POST",
  });
  await callApi("profile", 401, undefined, { cookie: sessionCookie });

  await User.deleteOne({ _id: evalUser._id });
  await callApi("profile", 401, undefined, { token: tokenA.token });
}
