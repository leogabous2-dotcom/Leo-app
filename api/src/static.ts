import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";
import path from "node:path";

const NO_CACHE = "no-cache";
const IMMUTABLE = "public, max-age=31536000, immutable";

/** Vite puts content-hashed files in /assets/. Also treat "name-<hash>.ext" anywhere as hashed. */
export function cacheControlFor(urlPath: string): string {
  const p = urlPath.split("?")[0] ?? "";
  const base = path.posix.basename(p);
  if (base === "index.html" || base === "sw.js" || base === "service-worker.js" || /^workbox-[^/]*\.js$/.test(base)
    || base === "manifest.webmanifest" || base === "manifest.json" || base === "registerSW.js") return NO_CACHE;
  if (p.startsWith("/assets/") || /-([\w-]{8,})\.[a-z0-9]+$/i.test(base)) return IMMUTABLE;
  return "public, max-age=3600";
}

const isApiPath = (p: string) => p === "/api" || p.startsWith("/api/") || p === "/health";

/** Serve the built web app (WEB_DIST_DIR) at /, with SPA fallback to index.html for non-API GET routes. */
export async function registerWebStatic(app: FastifyInstance, root: string) {
  await app.register(fastifyStatic, {
    root,
    prefix: "/",
    index: ["index.html"],
    wildcard: false,
    cacheControl: false,
    setHeaders(res, filePath) {
      const rel = "/" + path.relative(root, filePath).split(path.sep).join("/");
      res.header("Cache-Control", rel === "/index.html" ? NO_CACHE : cacheControlFor(rel));
    },
  });

  app.setNotFoundHandler((req, reply) => {
    const p = (req.url.split("?")[0] ?? "/");
    const wantsHtml = (req.method === "GET" || req.method === "HEAD") && !isApiPath(p)
      && !path.posix.extname(p) && String(req.headers.accept ?? "").includes("text/html") || 
      ((req.method === "GET" || req.method === "HEAD") && !isApiPath(p) && !path.posix.extname(p));
    if (wantsHtml) {
      return reply.header("Cache-Control", NO_CACHE).type("text/html; charset=utf-8").sendFile("index.html");
    }
    return reply.status(404).send({ error: { code: "not_found", message: isApiPath(p) ? "Rutten hittades inte" : "Filen hittades inte" } });
  });
}
