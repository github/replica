import { createHash } from "node:crypto"

import { digestDistFileHashes } from "../digest-dist-file-hashes/index.ts"
import type { BuildPackageFile } from "../types.ts"

/** Returns the dist package identity for files already held in memory. */
export function digestDistFiles(files: BuildPackageFile[]): string {
  return digestDistFileHashes(
    files.map(({ path, kind, bytes }) => ({
      path,
      kind,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    })),
  )
}
