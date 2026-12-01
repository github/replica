export interface PublicShareExportStorageSettings {
  accountUrl: string
  container: string
  managedIdentityClientId?: string
}

/** Applies a write only if the object is unchanged since `head`, or still absent. */
export type PublicShareWriteCondition = { ifMatch: string } | { ifNoneMatch: "*" }

/** Writes, reads, lists and deletes public share export objects. */
export interface PublicShareExportStorage {
  /** Objects larger than maximumBytes are unavailable. */
  read(
    key: string,
    maximumBytes: number,
  ): Promise<{ status: "ok"; bytes: Buffer } | { status: "not-found" | "unavailable" }>
  /** Reads an object's version tag and metadata without its bytes. */
  head(
    key: string,
  ): Promise<
    | { status: "ok"; etag: string; metadata: Record<string, string> }
    | { status: "not-found" | "unavailable" }
  >
  /** Writes only when no object exists at the key. */
  create(
    key: string,
    bytes: Uint8Array,
    contentType: string,
  ): Promise<{ status: "ok" | "already-exists" | "unavailable" }>
  /** Creates or overwrites the object at the key when the condition still holds. */
  replace(
    key: string,
    bytes: Uint8Array,
    contentType: string,
    options: { condition: PublicShareWriteCondition; metadata: Record<string, string> },
  ): Promise<{ status: "ok" | "condition-failed" | "unavailable" }>
  delete(key: string): Promise<{ status: "ok" | "not-found" | "unavailable" }>
  /** Lists every object key under the prefix. */
  list(prefix: string): Promise<{ status: "ok"; keys: string[] } | { status: "unavailable" }>
}
