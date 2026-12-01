import type { PublicShareExportStorage } from "../../server/integrations/azure-blob/create-public-share-export-storage/types"

type Operation = "read" | "head" | "create" | "replace" | "delete" | "list"

interface StoredObject {
  bytes: Buffer
  etag: string
  metadata: Record<string, string>
}

/**
 * An in-memory public export container with the Azure adapter's contract, including version
 * tags for conditional writes. It records each successful write in order, `failNext` makes the
 * next matching operations unavailable, `beforeWrite` hooks run before a write is applied, and
 * `afterReplace` hooks run after a replace lands and may throw to simulate a writer that stops.
 */
export function createMemoryPublicShareExportStorage() {
  const stored = new Map<string, StoredObject>()
  const writes: string[] = []
  const failures: Array<{ operation: Operation; key: RegExp; remaining: number }> = []
  const beforeWrite: Array<(key: string) => Promise<void> | void> = []
  const afterWrite: Array<(key: string) => void> = []
  let version = 0

  function fails(operation: Operation, key: string) {
    const failure = failures.find(
      (entry) => entry.operation === operation && entry.key.test(key) && entry.remaining > 0,
    )
    if (!failure) return false
    failure.remaining--
    return true
  }

  function store(key: string, bytes: Uint8Array, metadata: Record<string, string> = {}) {
    stored.set(key, { bytes: Buffer.from(bytes), etag: `"${++version}"`, metadata })
    writes.push(key)
  }

  const storage: PublicShareExportStorage = {
    read(key, maximumBytes) {
      if (fails("read", key)) return Promise.resolve({ status: "unavailable" })
      const object = stored.get(key)
      if (!object) return Promise.resolve({ status: "not-found" })
      return Promise.resolve(
        object.bytes.byteLength > maximumBytes
          ? { status: "unavailable" }
          : { status: "ok", bytes: Buffer.from(object.bytes) },
      )
    },
    head(key) {
      if (fails("head", key)) return Promise.resolve({ status: "unavailable" })
      const object = stored.get(key)
      return Promise.resolve(
        object
          ? { status: "ok", etag: object.etag, metadata: { ...object.metadata } }
          : { status: "not-found" },
      )
    },
    async create(key, bytes) {
      for (const hook of beforeWrite) await hook(key)
      if (fails("create", key)) return { status: "unavailable" }
      if (stored.has(key)) return { status: "already-exists" }
      store(key, bytes)
      return { status: "ok" }
    },
    async replace(key, bytes, _contentType, { condition, metadata }) {
      for (const hook of beforeWrite) await hook(key)
      if (fails("replace", key)) return { status: "unavailable" }
      const current = stored.get(key)
      if ("ifMatch" in condition ? current?.etag !== condition.ifMatch : current) {
        return { status: "condition-failed" }
      }
      store(key, bytes, metadata)
      for (const hook of afterWrite) hook(key)
      return { status: "ok" }
    },
    delete(key) {
      if (fails("delete", key)) return Promise.resolve({ status: "unavailable" })
      return Promise.resolve({ status: stored.delete(key) ? "ok" : "not-found" })
    },
    list(prefix) {
      if (fails("list", prefix)) return Promise.resolve({ status: "unavailable" })
      return Promise.resolve({
        status: "ok",
        keys: [...stored.keys()].filter((key) => key.startsWith(prefix)),
      })
    },
  }

  return {
    storage,
    /** Stored bytes by key, for direct inspection and arrangement. */
    objects: {
      has: (key: string) => stored.has(key),
      keys: () => stored.keys(),
      values: () => [...stored.values()].map(({ bytes }) => bytes),
      get size() {
        return stored.size
      },
      set: (key: string, bytes: Buffer) => store(key, bytes),
      delete: (key: string) => stored.delete(key),
    },
    writes,
    json(key: string) {
      const object = stored.get(key)
      return object
        ? (JSON.parse(object.bytes.toString("utf8")) as Record<string, unknown>)
        : undefined
    },
    revision(key: string) {
      return stored.get(key)?.metadata.revision
    },
    failNext(operation: Operation, key: RegExp, times = 1) {
      failures.push({ operation, key, remaining: times })
    },
    beforeWrite(hook: (key: string) => Promise<void> | void) {
      beforeWrite.push(hook)
    },
    afterReplace(hook: (key: string) => void) {
      afterWrite.push(hook)
    },
  }
}
