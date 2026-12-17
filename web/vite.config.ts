import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const root = path.dirname(fileURLToPath(import.meta.url));

/** `'/'` by default. GitHub Pages uses `'/Leo-app/'` (leading and trailing slash). */
export function normalizeBasePath(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  if (!value || value === "/") return "/";
  const withLeading = value.startsWith("/") ? value : `/${value}`;
  return withLeading.endsWith("/") ? withLeading : `${withLeading}/`;
}

function pagesCompat(base: string): Plugin {
  return {
    name: "leo-pages-compat",
    apply: "build",
    closeBundle() {
      const dist = path.join(root, "dist");
      copyFileSync(path.join(dist, "index.html"), path.join(dist, "404.html"));
      const manifestPath = path.join(dist, "manifest.webmanifest");
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        start_url?: string;
        scope?: string;
        icons?: { src: string }[];
      };
      const prefix = base === "/" ? "" : base.slice(0, -1);
      const rooted = (src: string) => (src.startsWith("/") ? `${prefix}${src}` : `${base}${src}`);
      manifest.start_url = base;
      manifest.scope = base;
      for (const icon of manifest.icons ?? []) icon.src = rooted(icon.src);
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    },
  };
}

const base = normalizeBasePath(process.env.VITE_BASE_PATH);

// changeOrigin stays false so the browser Host (localhost:5173) is forwarded.
// The API rejects cross-site writes unless Origin host matches Host, and the
// session cookie must be first-party on the Vite origin.
export default defineConfig({
  base,
  plugins: [react(), pagesCompat(base)],
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: false,
      },
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 5173,
  },
});
