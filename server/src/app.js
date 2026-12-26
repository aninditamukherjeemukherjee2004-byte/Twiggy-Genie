import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { randomUUID } from "node:crypto";
import { databaseReady } from "./db/connect.js";
import { catalogueCollections } from "./db/indexes.js";
import { mcpRouter } from "./mcp/transport.js";
import { errorHandler } from "./middleware/errors.js";
import { chatRoutes } from "./routes/chat.js";
import { commerceRoutes } from "./routes/commerce.js";
import { identityRoutes } from "./routes/identity.js";
import { voiceRoutes } from "./routes/voice.js";
import { catalogueRoutes } from "./routes/search.js";
import { createSessionService } from "./services/auth/session.js";
import { createTokenService } from "./services/auth/tokens.js";
import { createHttpEmbedder } from "./services/search/retrieve.js";

/**
 * Create and configure the Express application.
 * @param {object} settings
 * @returns {import("express").Express}
 */
export function createApp(settings) {
  const app = express();
  const tokenService = createTokenService(settings);
  const sessionService = createSessionService(settings);

  app.disable("x-powered-by");

  app.use((_req, res, next) => {
    res.locals.requestId = randomUUID();
    next();
  });

  app.get("/live", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/health", async (_req, res) => {
    const timeout = settings.operations.database.ping_timeout_ms;
    const connected = await databaseReady(timeout);
    const head =
      connected &&
      (await catalogueCollections()
        .heads.findOne({}, { timeoutMS: timeout })
        .catch(() => null));
    const ready = Boolean(head);

    res
      .set("Cache-Control", "no-store")
      .status(ready ? 200 : 503)
      .json({
        status: ready ? "ok" : "unavailable",
        offline: !settings.AI_SERVICE_URL && !settings.QDRANT_URL,
        database: connected ? "connected" : "unavailable",
      });
  });

  app.use(
    "/api",
    cors({ origin: settings.CLIENT_ORIGIN, credentials: true }),
    cookieParser(),
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    express.json({ limit: settings.operations.limits.body_bytes }),
    identityRoutes(tokenService, sessionService, settings.CLIENT_ORIGIN),
    catalogueRoutes(
      tokenService,
      sessionService,
      settings.CLIENT_ORIGIN,
      settings.operations.eta,
      settings.AI_SERVICE_URL
        ? createHttpEmbedder(
            settings.AI_SERVICE_URL,
            settings.operations.retry.read.dependency_timeout_ms
          )
        : null
    ),
    commerceRoutes(tokenService, sessionService, settings.CLIENT_ORIGIN, settings),
    voiceRoutes(tokenService, sessionService, settings.CLIENT_ORIGIN, settings),
    chatRoutes(tokenService, sessionService, settings.CLIENT_ORIGIN, settings)
  );

  app.use(mcpRouter(tokenService, settings));

  app.use(errorHandler);

  return app;
}
