import { reactRouter } from "@react-router/dev/vite"
import { fileURLToPath } from "node:url"
import { defaultServerConditions, defineConfig } from "vite"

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
    // Keep React Router's browser conditions out of Node's Primer imports.
    resolve: { conditions: [...defaultServerConditions] },
    noExternal: ["@primer/react-brand", "@primer/react", "@primer/octicons-react"],
    optimizeDeps: {
      include: [
        "@primer/react-brand",
        "@primer/react",
        "@primer/octicons-react",
        controlsValidatorModule,
      ],
      exclude: ["react", "react-dom"],
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: apiProxy,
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
