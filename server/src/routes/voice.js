import { raw, Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";

const formats = new Set(["audio/webm", "audio/mp4", "audio/ogg"]);
const speechSchema = z.strictObject({
  text: z.string().trim().min(1).max(1000),
  language: z.enum(["en", "hinglish"]),
});

export function voiceRoutes(tokenService, sessionService, allowedOrigin, settings) {
  const router = Router();
  const requireAuth = authenticate(tokenService, sessionService, allowedOrigin);

  async function forward(path, body, type) {
    if (!settings.AI_SERVICE_URL) return null;
    try {
      return await fetch(new URL(path, settings.AI_SERVICE_URL), {
        method: "POST",
        headers: { "Content-Type": type },
        body,
        signal: AbortSignal.timeout(22000),
      });
    } catch {
      return null;
    }
  }

  router.post(
    "/voice/transcribe",
    requireAuth,
    raw({ type: [...formats], limit: "4mb", inflate: false }),
    async (req, res) => {
      const format = req.get("Content-Type")?.split(";")[0];
      if (!formats.has(format)) {
        return res
          .status(415)
          .json({ safe_message: "This browser's recording format is unsupported." });
      }
      if (!Buffer.isBuffer(req.body) || !req.body.length) {
        return res
          .status(422)
          .json({ safe_message: "No audio recorded. Try again or type your message." });
      }
      const response = await forward("/transcribe", req.body, format);
      if (response?.ok) return res.json(await response.json());
      if (response?.status === 429) {
        return res
          .status(429)
          .json({
            safe_message: "The free voice limit was reached. Type your message or try again later.",
          });
      }
      if (response?.status === 422) {
        return res
          .status(422)
          .json({
            safe_message: "Genie couldn't hear that clearly. Try again or type your message.",
          });
      }
      return res
        .status(503)
        .json({ safe_message: "Voice input is unavailable. You can still type your message." });
    }
  );

  router.post("/voice/speak", requireAuth, async (req, res) => {
    const body = speechSchema.parse(req.body);
    const response = await forward("/speak", JSON.stringify(body), "application/json");
    if (response?.ok) return res.json(await response.json());
    return res.status(503).json({ safe_message: "Cloud voice unavailable." });
  });

  return router;
}
