import fs from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { buildTitleBootScript } from "./src/pageTitles";

/** Injects an inline <head> script that sets the translated page title before
 *  first paint, so a refresh never flashes the landing title (see pageTitles.ts). */
function titleBoot(): Plugin {
  return {
    name: "sonae-title-boot",
    transformIndexHtml(html) {
      const dir = fileURLToPath(new URL("./src/locales", import.meta.url));
      const locales = Object.fromEntries(
        fs
          .readdirSync(dir)
          .filter((lang) => fs.existsSync(`${dir}/${lang}/translation.json`))
          .map((lang) => [
            lang,
            JSON.parse(fs.readFileSync(`${dir}/${lang}/translation.json`, "utf8")),
          ]),
      );
      return html.replace(
        "</title>",
        `</title>\n    <script>${buildTitleBootScript(locales)}</script>`,
      );
    },
  };
}

export default defineConfig({
  plugins: [react(), titleBoot()],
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
        // Keep the browser Host (e.g. localhost:8080 / app.sonae.localhost:8080).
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
