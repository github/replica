import { reactRouter } from "@react-router/dev/vite"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vite"

import { viteAliases } from "./vite-aliases.ts"
import {
  controlsValidatorPlugin,
  controlsValidatorModule,
  controlsValidatorPath,
} from "./controls-validator-plugin.ts"

const apiProxy = Object.fromEntries(
  ["/api", "/mcp", "/register", "/authorize", "/token", "/revoke", "/.well-known"].map((path) => [
    path,
    { target: "http://127.0.0.1:3001", ws: true },
  ]),
)

export default defineConfig({
  plugins: [reactRouter(), controlsValidatorPlugin()],
  ssr: {
    noExternal: ["@primer/react-brand", "@primer/octicons-react"],
    optimizeDeps: {
      include: ["@primer/react-brand", "@primer/octicons-react", controlsValidatorModule],
      exclude: ["react", "react-dom"],
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: apiProxy,
    // Compile pages at startup so the first visit to each one does not wait for it.
    warmup: {
      clientFiles: [
        "./client/application/hub/root.tsx",
        "./client/application/hub/routes/*/index.tsx",
      ],
    },
    // Local prototypes and artifacts are separate apps and data, not Hub source.
    watch: {
      ignored: [".local", "storage"].map(
        (directory) => `${fileURLToPath(new URL(directory, import.meta.url))}/**`,
      ),
    },
  },
  preview: {
    port: 5173,
    strictPort: true,
    proxy: apiProxy,
  },
  resolve: { alias: { ...viteAliases, [controlsValidatorModule]: controlsValidatorPath } },
  optimizeDeps: { include: [controlsValidatorModule] },
})
