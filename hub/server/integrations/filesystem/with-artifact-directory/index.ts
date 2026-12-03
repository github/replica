import { constants } from "node:fs"
import { lstat, open } from "node:fs/promises"
import { isAbsolute, sep } from "node:path"

function isLocalDevelopment() {
  const localMode = process.env.HUB_LOCAL_MODE
  return (localMode === "true" || localMode === "1") && process.env.NODE_ENV === "development"
}

export async function withArtifactDirectory<T>(
  directory: string,
  operation: (path: string) => Promise<T>,
): Promise<T> {
  if (process.platform !== "linux") {
    // Without /proc/self/fd, local development trusts the configured directory instead.
    if (
      !isLocalDevelopment() ||
      !isAbsolute(directory) ||
      directory.includes("\0") ||
      directory.split(/[\\/]/).some((part) => part === "." || part === "..")
    ) {
      throw new Error("Artifact directory is unavailable.")
    }
    const stats = await lstat(directory).catch(() => undefined)
    if (!stats?.isDirectory()) throw new Error("Artifact directory is unavailable.")
    return await operation(directory.endsWith(sep) ? directory.slice(0, -1) : directory)
  }
  if (
    !directory.startsWith("/") ||
    directory.includes("\0") ||
    directory.split("/").some((part) => part === "." || part === "..")
  ) {
    throw new Error("Artifact directory is unavailable.")
  }
  let handle = await open("/", constants.O_RDONLY | constants.O_DIRECTORY)
  try {
    // Pinned directory descriptors prevent ancestor replacement from following a symlink.
    for (const part of directory.split("/").filter(Boolean)) {
      const next = await open(
        `/proc/self/fd/${handle.fd}/${part}`,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      ).catch(() => {
        throw new Error("Artifact directory is unavailable.")
      })
      await handle.close()
      handle = next
    }
    return await operation(`/proc/self/fd/${handle.fd}`)
  } finally {
    await handle.close()
  }
}
