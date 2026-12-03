import "dotenv/config"

import { applyLocalArtifactStorageDefaults } from "../../domains/local-development/apply-local-artifact-storage-defaults/index.ts"

// Make local sign-in the default for the development API. Use dev:api:live when
// testing a real provider.
process.env.NODE_ENV ??= "development"
process.env.HUB_LOCAL_MODE = "true"
process.env.HUB_LOCAL_SIGN_IN = "true"
await applyLocalArtifactStorageDefaults(process.env)
process.env.HUB_PREVIEW_ORIGIN ??= `http://preview.localhost:${process.env.PORT ?? "3001"}`

await import("../../index.ts")
