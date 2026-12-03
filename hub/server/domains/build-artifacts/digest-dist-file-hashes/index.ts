import { createHash } from "node:crypto"

import type { BuildPackageFileHash } from "../types.ts"

/**
 * Returns the dist package identity shared with the build action's digest-dist-package:
 * SHA-256 over sorted `name\0sha256(bytes)\n` lines for dist files and templates.json.
 */
export function digestDistFileHashes(files: BuildPackageFileHash[]): string {
  const lines = files
    .filter((file) => file.kind !== "screenshot")
    .sort((left, right) => (left.path < right.path ? -1 : 1))
  const digest = createHash("sha256")
  for (const line of lines) digest.update(`${line.path}\0${line.sha256}\n`)
  return `sha256:${digest.digest("hex")}`
}
