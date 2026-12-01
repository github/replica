import { constants } from "node:fs"
import { open, realpath } from "node:fs/promises"
import { dirname, join } from "node:path"

type ReadResult =
  { status: "ok"; bytes: Buffer } | { status: "not-found" } | { status: "unavailable" }

const keyPattern =
  /^shares\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(?:manifest\.json|policy\.json|files\/[0-9a-f]{64})$/

/**
 * Reads public export objects from a local directory, for development and tests. The directory
 * must be trusted; the reader refuses symbolic links inside it but does not pin its ancestors.
 */
export function createPublicShareFileObjectReader(directory: string) {
  return async (key: string, maximumBytes: number, signal: AbortSignal): Promise<ReadResult> => {
    if (!keyPattern.test(key)) return { status: "unavailable" }
    try {
      signal.throwIfAborted()
      const root = await realpath(directory)
      const parent = join(root, dirname(key))
      if ((await realpath(parent)) !== parent) return { status: "unavailable" }
      const handle = await open(
        join(parent, key.slice(key.lastIndexOf("/") + 1)),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      )
      try {
        const stat = await handle.stat()
        if (!stat.isFile() || stat.size > maximumBytes) return { status: "unavailable" }
        const bytes = Buffer.alloc(stat.size)
        let offset = 0
        while (offset < bytes.byteLength) {
          signal.throwIfAborted()
          const { bytesRead } = await handle.read(bytes, offset, bytes.byteLength - offset, offset)
          if (!bytesRead) return { status: "unavailable" }
          offset += bytesRead
        }
        return { status: "ok", bytes }
      } finally {
        await handle.close()
      }
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : null
      return code === "ENOENT" ? { status: "not-found" } : { status: "unavailable" }
    }
  }
}
