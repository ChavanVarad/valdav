import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { IncomingMessage } from "node:http";

const host = process.env.TAURI_DEV_HOST;

function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * Dev-only server middleware that proxies:
 * 1) `/__dev_ics_proxy?url=...` — HTTPS .ics feeds (Google Calendar secret links)
 * 2) `/__dev_caldav_proxy` — Nextcloud / RFC 4791 CalDAV (PROPFIND, REPORT, PUT, DELETE)
 *
 * This lets both Google Calendar and Nextcloud CalDAV work directly in `npm run dev`
 * without browser CORS limits. Inside Tauri, Rust makes these requests natively.
 */
function devProxyPlugin(): Plugin {
  return {
    name: "valdav-dev-proxy",
    configureServer(server) {
      server.middlewares.use("/__dev_ics_proxy", async (req, res) => {
        try {
          const parsed = new URL(req.url || "", "http://localhost");
          const target = parsed.searchParams.get("url");
          if (!target || !/^https?:\/\//i.test(target)) {
            res.statusCode = 400;
            res.end("Expected an http(s):// url query parameter");
            return;
          }
          const upstream = await fetch(target, {
            headers: { "User-Agent": "Valdav/0.1 (RFC5545)" },
          });
          res.statusCode = upstream.status;
          res.setHeader(
            "Content-Type",
            upstream.headers.get("content-type") || "text/calendar; charset=utf-8"
          );
          res.end(await upstream.text());
        } catch (err) {
          res.statusCode = 502;
          res.end(err instanceof Error ? err.message : "Proxy fetch failed");
        }
      });

      server.middlewares.use("/__dev_caldav_proxy", async (req, res) => {
        try {
          const target = req.headers["x-caldav-target"];
          const targetUrl = Array.isArray(target) ? target[0] : target;
          if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
            res.statusCode = 400;
            res.end("Missing valid x-caldav-target header");
            return;
          }

          const method =
            (Array.isArray(req.headers["x-caldav-method"])
              ? req.headers["x-caldav-method"][0]
              : req.headers["x-caldav-method"]) ||
            req.method ||
            "GET";

          const forwardHeaders: Record<string, string> = {
            "User-Agent": "Valdav/0.1 (CalDAV)",
          };
          const passList = [
            "authorization",
            "depth",
            "content-type",
            "if-match",
            "if-none-match",
            "accept",
          ];
          for (const h of passList) {
            const val = req.headers[h];
            if (typeof val === "string" && val.length > 0) {
              forwardHeaders[h] = val;
            }
          }

          const bodyBuf = await readRequestBody(req);
          const hasBody = bodyBuf.length > 0 && method !== "GET" && method !== "HEAD";

          const upstream = await fetch(targetUrl, {
            method,
            headers: forwardHeaders,
            body: hasBody ? new Uint8Array(bodyBuf) : undefined,
            redirect: "manual",
          });

          // Report the real status in a header; 3xx is rewritten to 299 so the
          // browser does not follow the redirect itself (and lose method/auth).
          res.setHeader("X-Upstream-Status", String(upstream.status));
          const loc = upstream.headers.get("location");
          if (loc) res.setHeader("X-Upstream-Location", loc);
          res.statusCode =
            upstream.status >= 300 && upstream.status < 400 ? 299 : upstream.status;
          const etag = upstream.headers.get("etag");
          if (etag) res.setHeader("ETag", etag);
          const ct = upstream.headers.get("content-type");
          if (ct) res.setHeader("Content-Type", ct);

          const text = await upstream.text();
          res.end(text);
        } catch (err) {
          const e = err as Error & { cause?: { code?: string; message?: string } };
          const cause = e.cause ? ` (${e.cause.code ?? ""} ${e.cause.message ?? ""})`.trim() : "";
          res.statusCode = 502;
          res.setHeader("X-Proxy-Error", "1");
          res.end(`${e.message ?? "CalDAV proxy error"} ${cause}`.trim());
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), devProxyPlugin()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target:
      process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari13",
    minify: !process.env.TAURI_ENV_DEBUG ? "esbuild" : false,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
});
