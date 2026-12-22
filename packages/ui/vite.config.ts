import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    allowedHosts: ["localhost", "ui", "e2e-ui"],
    proxy: { "/api": process.env.PAYDAY_API_URL ?? "http://localhost:3000" },
  },
});
