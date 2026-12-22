import { randomUUID } from "node:crypto";
import { User } from "../models/index.js";

/**
 * Authenticate an incoming /mcp HTTP request using a Bearer JWT.
 * Never allows tool arguments to override caller identity or channel.
 * @param {{ verify: (token: string) => Promise<{ subject: string, authVersion?: number, channel?: string } | null> }} tokenService
 */
export function authenticateMcp(tokenService) {
  return async (req, res, next) => {
    const requestId = res.locals.requestId ?? randomUUID();
    const bearer = /^Bearer ([^\s]+)$/i.exec(req.get("authorization") ?? "")?.[1];
    const claims = bearer ? await tokenService.verify(bearer) : null;
    const user =
      claims && /^[a-f0-9]{24}$/.test(claims.subject)
        ? await User.findById(claims.subject)
        : null;

    if (!user || (claims.authVersion !== undefined && user.authVersion !== claims.authVersion)) {
      res
        .set("WWW-Authenticate", "Bearer")
        .status(401)
        .json({
          code: "UNAUTHORIZED",
          safe_message: "Valid Bearer token required for /mcp",
          retryable: false,
          request_id: requestId,
          recovery_action: "Supply a valid Bearer token and retry.",
        });
      return;
    }

    res.locals.user = user;
    res.locals.channel = claims.channel === "genie" ? "genie" : "mcp";
    res.locals.requestId = requestId;
    next();
  };
}
