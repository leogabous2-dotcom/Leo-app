import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// changeOrigin stays false so the browser Host (localhost:5173) is forwarded.
// The API rejects cross-site writes unless Origin host matches Host, and the
// session cookie must be first-party on the Vite origin.
export default defineConfig({
  plugins: [react()],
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
