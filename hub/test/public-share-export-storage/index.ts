import type { PublicShareExportStorage } from "../../server/integrations/azure-blob/create-public-share-export-storage/types"

type Operation = "read" | "create" | "replace" | "delete"

/**
 * An in-memory public export container with the Azure adapter's contract. It records each
 * successful write in order, and `failNext` makes the next matching operations unavailable.
 */
export function createMemoryPublicShareExportStorage() {
  const objects = new Map<string, Buffer>()
  const writes: string[] = []
  const failures: Array<{ operation: Operation; key: RegExp; remaining: number }> = []
  const beforeWrite: Array<(key: string) => Promise<void> | void> = []

  function fails(operation: Operation, key: string) {
    const failure = failures.find(
      (entry) => entry.operation === operation && entry.key.test(key) && entry.remaining > 0,
    )
    if (!failure) return false
    failure.remaining--
    return true
  }

  const storage: PublicShareExportStorage = {
    read(key, maximumBytes) {
      if (fails("read", key)) return Promise.resolve({ status: "unavailable" })
      const bytes = objects.get(key)
      if (!bytes) return Promise.resolve({ status: "not-found" })
      return Promise.resolve(
        bytes.byteLength > maximumBytes
          ? { status: "unavailable" }
          : { status: "ok", bytes: Buffer.from(bytes) },
      )
    },
    async create(key, bytes) {
      for (const hook of beforeWrite) await hook(key)
      if (fails("create", key)) return { status: "unavailable" }
      if (objects.has(key)) return { status: "already-exists" }
      objects.set(key, Buffer.from(bytes))
      writes.push(key)
      return { status: "ok" }
    },
    async replace(key, bytes) {
      for (const hook of beforeWrite) await hook(key)
      if (fails("replace", key)) return { status: "unavailable" }
      objects.set(key, Buffer.from(bytes))
      writes.push(key)
      return { status: "ok" }
    },
    delete(key) {
      if (fails("delete", key)) return Promise.resolve({ status: "unavailable" })
      return Promise.resolve({ status: objects.delete(key) ? "ok" : "not-found" })
    },
  }

  return {
    storage,
    objects,
    writes,
    json(key: string) {
      const bytes = objects.get(key)
      return bytes ? (JSON.parse(bytes.toString("utf8")) as Record<string, unknown>) : undefined
    },
    failNext(operation: Operation, key: RegExp, times = 1) {
      failures.push({ operation, key, remaining: times })
    },
    beforeWrite(hook: (key: string) => Promise<void> | void) {
      beforeWrite.push(hook)
    },
  }
}
