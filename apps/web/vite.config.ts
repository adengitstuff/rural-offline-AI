import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@core": fileURLToPath(new URL("../../packages/core/src", import.meta.url)),
    },
  },
  build: { chunkSizeWarningLimit: 900 },
  server: {
    // `npm run web` prints a LAN URL you can open on your iPhone.
    host: true,
    port: 5173,
    fs: { allow: ["../.."] },
  },
});
