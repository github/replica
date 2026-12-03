import path from "node:path"
import { fileURLToPath } from "node:url"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

import { replicaPreviewRegistration } from "./scripts/register-preview-server.ts"
import { viteAliases } from "./vite-aliases.ts"

const root = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  root,
  plugins: [replicaPreviewRegistration(), react()],
  resolve: { alias: viteAliases },
})
