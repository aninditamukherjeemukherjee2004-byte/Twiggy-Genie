import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd());
  const port = Number(env.VITE_PORT);
  if (command === "serve" && (!Number.isInteger(port) || port <= 0 || port > 65535)) {
    throw Error("Set VITE_PORT to a valid port");
  }
  return {
    plugins: [react(), tailwindcss()],
    server: { port, strictPort: true },
  };
});
