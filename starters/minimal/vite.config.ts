import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import type { Plugin } from "vite"

import { viteAliases } from "./vite-aliases.ts"

const root = path.dirname(fileURLToPath(import.meta.url))
const localRegistration = new URL("./scripts/register-preview-server.mts", import.meta.url)
const registrationScript =
  !existsSync(localRegistration) && existsSync(new URL("../catalog.tsv", import.meta.url))
    ? new URL("../shared/scripts/register-preview-server.mts", import.meta.url)
    : localRegistration
const { replicaPreviewRegistration }: { replicaPreviewRegistration(): Plugin } = await import(
  registrationScript.href
)

export default defineConfig({
  root,
  plugins: [replicaPreviewRegistration(), react()],
  resolve: { alias: viteAliases },
})
