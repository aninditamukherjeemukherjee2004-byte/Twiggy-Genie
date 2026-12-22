import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { Router } from "express";
import { authenticateMcp } from "./delegation.js";
import { createMcpServer } from "./tools.js";

/**
 * Create Express router for the remote Streamable HTTP /mcp endpoint.
 * @param {{ verify: (token: string) => Promise<{ subject: string, authVersion?: number, channel?: string } | null> }} tokenService
 * @param {object} settings
 * @returns {import("express").Router}
 */
export function mcpRouter(tokenService, settings) {
  const router = Router();
  const requireMcpAuth = authenticateMcp(tokenService);

  router.use(
    "/mcp",
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    express.json({ limit: settings.operations.limits.body_bytes }),
    requireMcpAuth
  );

  router.post("/mcp", async (req, res) => {
    const server = createMcpServer({
      user: res.locals.user,
      channel: res.locals.channel,
      requestId: res.locals.requestId,
      settings,
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      void transport.close();
      void server.close();
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  router.all("/mcp", (_req, res) => {
    res.set("Allow", "POST").status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed." },
      id: null,
    });
  });

  return router;
}
