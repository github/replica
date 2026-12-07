import "dotenv/config"

import { applyLocalArtifactStorageDefaults } from "../../domains/local-development/apply-local-artifact-storage-defaults/index.ts"

process.env.NODE_ENV ??= "development"
process.env.HUB_LOCAL_MODE = "true"
process.env.RUNTIME_MODE = "on-demand"
await applyLocalArtifactStorageDefaults(process.env)

await import("../../index.ts")
