import { createHash, randomBytes } from "node:crypto";
import { Session } from "../../models/index.js";

export const SESSION_COOKIE = "twiggy_session";

function hashToken(rawToken) {
  return createHash("sha256").update(rawToken).digest("hex");
}

/**
 * Create a server-backed browser session service.
 * @param {{ CLIENT_ORIGIN: string, operations: { auth: { session_ttl_seconds: number } } }} settings
 */
export function createSessionService(settings) {
  const ttlSeconds = settings.operations.auth.session_ttl_seconds;
  const secure = settings.CLIENT_ORIGIN.startsWith("https://");

  /**
   * Issue a new opaque session token and persist its hash.
   * @param {{ _id: import("mongoose").Types.ObjectId, authVersion: number }} user
   * @returns {Promise<{ token: string, expiresAt: Date }>}
   */
  async function issue(user) {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    await Session.create({
      tokenHash: hashToken(token),
      userId: user._id,
      authVersion: user.authVersion,
      expiresAt,
    });
    return { token, expiresAt };
  }

  /**
   * Verify a raw session token against active, unrevoked sessions.
   * @param {string} rawToken
   * @returns {Promise<{ userId: import("mongoose").Types.ObjectId, authVersion: number } | null>}
   */
  async function verify(rawToken) {
    if (!rawToken || typeof rawToken !== "string") {
      return null;
    }

    const session = await Session.findOne({
      tokenHash: hashToken(rawToken),
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    });

    return session ? { userId: session.userId, authVersion: session.authVersion } : null;
  }

  /**
   * Revoke an active session token.
   * @param {string} rawToken
   * @returns {Promise<void>}
   */
  async function revoke(rawToken) {
    if (!rawToken || typeof rawToken !== "string") {
      return;
    }

    await Session.updateOne(
      { tokenHash: hashToken(rawToken), revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
  }

  /**
   * Build cookie attributes for setting or clearing the session cookie.
   * @param {Date} [expires]
   */
  function cookieOptions(expires) {
    return {
      httpOnly: true,
      sameSite: /** @type {const} */ ("lax"),
      secure,
      path: "/",
      ...(expires ? { expires } : {}),
    };
  }

  return { issue, verify, revoke, cookieOptions };
}
