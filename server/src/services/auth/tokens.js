import { SignJWT, jwtVerify } from "jose";
import { randomUUID } from "node:crypto";

/**
 * Create a JWT token issuer and verifier bound to server auth settings.
 * @param {{ JWT_SECRET: string, operations: { auth: { issuer: string, audience: string, token_ttl_seconds: number } } }} settings
 */
export function createTokenService(settings) {
  const key = new TextEncoder().encode(settings.JWT_SECRET);
  const { issuer, audience, token_ttl_seconds: tokenTtlSeconds } = settings.operations.auth;

  /**
   * Issue a signed HS256 JWT for a user ID.
   * @param {string} subject
   * @param {number} [authVersion]
   * @param {"mcp" | "genie"} [channel]
   * @returns {Promise<string>}
   */
  function issue(subject, authVersion = 0, channel = "mcp") {
    return new SignJWT({ auth_version: authVersion, channel })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(subject)
      .setIssuer(issuer)
      .setAudience(audience)
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + tokenTtlSeconds)
      .sign(key);
  }

  /**
   * Verify a JWT and return its subject and authVersion if valid, or null otherwise.
   * @param {string} token
   * @returns {Promise<{ subject: string, authVersion?: number } | null>}
   */
  async function verify(token) {
    try {
      const { payload } = await jwtVerify(token, key, {
        algorithms: ["HS256"],
        issuer,
        audience,
        typ: "JWT",
        requiredClaims: ["exp", "iat", "sub"],
      });

      if (typeof payload.sub !== "string") {
        return null;
      }

      return {
        subject: payload.sub,
        authVersion: typeof payload.auth_version === "number" ? payload.auth_version : undefined,
        channel: typeof payload.channel === "string" ? payload.channel : undefined,
      };
    } catch {
      return null;
    }
  }

  return { issue, verify };
}
