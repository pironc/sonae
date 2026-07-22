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
      "/api": {
        target: process.env.VITE_API_PROXY || "http://localhost:8000",
        // Keep the browser Host (e.g. localhost:8080 / app.talos.localhost:8080).
        // changeOrigin would rewrite it to `backend:8000` and break Google OAuth
        // host checks / CSRF cookie scoping.
        changeOrigin: false,
        configure: (proxy) => {
          proxy.on("proxyReq", (proxyReq, req) => {
            const host = req.headers.host;
            if (host) {
              proxyReq.setHeader("X-Forwarded-Host", host);
            }
            const proto = req.headers["x-forwarded-proto"] || "http";
            proxyReq.setHeader("X-Forwarded-Proto", String(proto));
          });
        },
      },
    },
  },
});
