export interface PublicShareExportStorageSettings {
  accountUrl: string
  container: string
  managedIdentityClientId?: string
}

/** Writes, reads and deletes public share export objects by exact key, without listing. */
export interface PublicShareExportStorage {
  /** Objects larger than maximumBytes are unavailable. */
  read(
    key: string,
    maximumBytes: number,
  ): Promise<{ status: "ok"; bytes: Buffer } | { status: "not-found" | "unavailable" }>
  /** Writes only when no object exists at the key. */
  create(
    key: string,
    bytes: Uint8Array,
    contentType: string,
  ): Promise<{ status: "ok" | "already-exists" | "unavailable" }>
  /** Creates or overwrites the object at the key. */
  replace(
    key: string,
    bytes: Uint8Array,
    contentType: string,
  ): Promise<{ status: "ok" | "unavailable" }>
  delete(key: string): Promise<{ status: "ok" | "not-found" | "unavailable" }>
}
