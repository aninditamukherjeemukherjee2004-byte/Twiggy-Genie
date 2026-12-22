import { randomUUID } from "node:crypto";
import { User } from "../models/index.js";
import { SESSION_COOKIE } from "../services/auth/session.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function requestOrigin(req) {
  const origin = req.get("origin");
  if (origin) {
    return origin;
  }

  const referer = req.get("referer");
  if (!referer) {
    return null;
  }

  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

function sendAuthError(res, status, code, safeMessage, recoveryAction) {
  if (status === 401) {
    res.set("WWW-Authenticate", "Bearer");
  }

  res.status(status).json({
    code,
    safe_message: safeMessage,
    retryable: false,
    request_id: res.locals.requestId ?? randomUUID(),
    recovery_action: recoveryAction,
  });
}

/**
 * Create Express middleware that authenticates Bearer JWTs or browser session cookies.
 * Enforces origin-based CSRF checks on cookie-authenticated mutations.
 * @param {{ verify: (token: string) => Promise<{ subject: string, authVersion?: number } | null> }} tokenService
 * @param {{ verify: (token: string) => Promise<{ userId: import("mongoose").Types.ObjectId, authVersion: number } | null> }} sessionService
 * @param {string} allowedOrigin
 * @returns {import("express").RequestHandler}
 */
export function authenticate(tokenService, sessionService, allowedOrigin) {
  return async (req, res, next) => {
    const bearer = /^Bearer ([^\s]+)$/i.exec(req.get("authorization") ?? "")?.[1];
    if (bearer) {
      const claims = await tokenService.verify(bearer);
      const user =
        claims && /^[a-f0-9]{24}$/.test(claims.subject)
          ? await User.findById(claims.subject)
          : null;

      if (!user || (claims.authVersion !== undefined && user.authVersion !== claims.authVersion)) {
        sendAuthError(res, 401, "UNAUTHORIZED", "Authentication required", "Sign in or mint a new token.");
        return;
      }

      res.locals.user = user;
      res.locals.authType = "bearer";
      next();
      return;
    }

    const sessionToken = req.cookies?.[SESSION_COOKIE];
    if (sessionToken) {
      if (!SAFE_METHODS.has(req.method) && requestOrigin(req) !== allowedOrigin) {
        sendAuthError(
          res,
          403,
          "CSRF_FORBIDDEN",
          "Request origin is not permitted for session mutation",
          "Retry from the authorized web origin."
        );
        return;
      }

      const session = await sessionService.verify(sessionToken);
      const user = session ? await User.findById(session.userId) : null;
      if (!user || user.authVersion !== session.authVersion) {
        sendAuthError(res, 401, "UNAUTHORIZED", "Session expired or revoked", "Sign in again.");
        return;
      }

      res.locals.user = user;
      res.locals.authType = "session";
      res.locals.sessionToken = sessionToken;
      next();
      return;
    }

    sendAuthError(res, 401, "UNAUTHORIZED", "Authentication required", "Sign in or supply a bearer token.");
  };
}
