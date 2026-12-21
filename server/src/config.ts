import "dotenv/config";
import { z } from "zod";

export const serverSettings = z.object({
  PORT: z.coerce.number().int().min(1).max(65535),
  CLIENT_ORIGIN: z.url(),
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\/.+/),
  JWT_SECRET: z.string().trim().min(32),
  TOKEN_TTL_SECONDS: z.coerce.number().int().positive(),
  PREVIEW_TTL_SECONDS: z.coerce.number().int().positive(),
});

export function loadSettings() {
  const result = serverSettings.safeParse(process.env);
  if (!result.success) {
    throw new Error("Invalid settings " + result.error.issues.map(i => i.path.join(".")).join(", "));
  }
  return result.data;
}
