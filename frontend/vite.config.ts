import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8000",
      // Mirrors nginx.conf's /tiles/ block for local (non-Docker) dev: Martin
      // needs X-Rewrite-URL (the un-rewritten external path, so it knows
      // tiles live under /tiles/*) and X-Forwarded-Host/-Proto (so its
      // self-referential TileJSON URLs point back at :5173/tiles/*, not at
      // itself on :3000) to embed correct absolute URLs in its TileJSON.
      "/tiles": {
        target: "http://localhost:3000",
        // Keep the /tiles prefix in X-Rewrite-URL (Martin needs the external
        // path) but strip it from the upstream request. changeOrigin avoids
        // the dev proxy mangling percent-encoded spaces in font stack names.
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/tiles/, ""),
        configure: (proxy) => {
          proxy.on("proxyReq", (proxyReq, req) => {
            const external = req.originalUrl ?? req.url ?? "";
            proxyReq.setHeader("X-Rewrite-URL", external);
            proxyReq.setHeader("X-Forwarded-Host", req.headers.host ?? "");
            proxyReq.setHeader("X-Forwarded-Proto", "http");
          });
        },
      },
    },
  },
});
