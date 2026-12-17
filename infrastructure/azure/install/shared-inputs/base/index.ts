import { join } from "node:path"

import { readPrivateFile, writePrivateFile } from "../../../../installer/private-files/index.ts"

// Which shared revision this machine's copy was loaded from or last published as.
// Local changes made on top of the current revision can be deployed; a copy based on an older revision is a conflict.
export function sharedBase(workspace: string) {
  const path = join(workspace, "shared-inputs-base.json")
  return {
    async read(): Promise<{ etag: string; revision: number } | undefined> {
      const content = await readPrivateFile(path, { createDirectory: false })
      if (content === undefined) return undefined
      try {
        const value: unknown = JSON.parse(content)
        if (
          typeof value === "object" &&
          value !== null &&
          "version" in value &&
          value.version === 1 &&
          "etag" in value &&
          typeof value.etag === "string" &&
          "revision" in value &&
          typeof value.revision === "number"
        )
          return { etag: value.etag, revision: value.revision }
      } catch {
        // An unreadable marker proves nothing, so the copy is treated as a conflict.
      }
      return undefined
    },
    async write(etag: string | undefined, revision: number): Promise<void> {
      if (etag) await writePrivateFile(path, JSON.stringify({ version: 1, etag, revision }))
    },
  }
}
