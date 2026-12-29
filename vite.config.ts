/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import solid from "vite-plugin-solid";
import process from "node:process";
import { artifactRuntime } from "./scripts/artifactRuntime.ts";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig(() => ({
  plugins: [solid(), artifactRuntime()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    // The app's policy blocks fonts inside the CSS, which is where Vite puts small ones.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined),
  },
  test: {
    // The sidecar runs its own tests with node:test.
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
    // vite-plugin-solid defaults to jsdom; these tests only cover plain logic.
    environment: "node",
  },
}));
