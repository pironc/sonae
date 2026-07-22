import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    // Accept the local subdomain hosts used for the landing/app split
    // (lvh.me + *.lvh.me and *.localhost all resolve to 127.0.0.1).
    allowedHosts: [".lvh.me", ".localhost"],
    // Docker Compose maps this to the backend service; native `npm run dev`
    // falls back to the local uvicorn on :8000.
    proxy: {
      "/api": process.env.VITE_API_PROXY || "http://localhost:8000",
    },
  },
});
