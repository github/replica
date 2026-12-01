import { ManagedIdentityCredential } from "@azure/identity"
import { BlobServiceClient } from "@azure/storage-blob"

import type { PublicShareExportStorage, PublicShareExportStorageSettings } from "./types.ts"

function errorCode(error: unknown) {
  return (error as { details?: { errorCode?: string } } | null)?.details?.errorCode
}

function statusCode(error: unknown) {
  return (error as { statusCode?: number } | null)?.statusCode
}

/**
 * Writes public share exports with Hub's managed identity, scoped to the export container. The
 * identity needs create, overwrite, read, list and delete there.
 */
export function createPublicShareExportStorage(
  settings: PublicShareExportStorageSettings,
): PublicShareExportStorage {
  const credential = settings.managedIdentityClientId
    ? new ManagedIdentityCredential({ clientId: settings.managedIdentityClientId })
    : new ManagedIdentityCredential()
  const container = new BlobServiceClient(settings.accountUrl, credential).getContainerClient(
    settings.container,
  )

  return {
    async read(key, maximumBytes) {
      try {
        const response = await container.getBlockBlobClient(key).download()
        const stream = response.readableStreamBody
        if (!stream) return { status: "unavailable" }
        try {
          const length = response.contentLength
          if (length === undefined || length > maximumBytes) return { status: "unavailable" }
          const chunks: Buffer[] = []
          let received = 0
          for await (const chunk of stream) {
            const bytes = Buffer.from(chunk as Uint8Array)
            received += bytes.byteLength
            if (received > length) return { status: "unavailable" }
            chunks.push(bytes)
          }
          if (received !== length) return { status: "unavailable" }
          return { status: "ok", bytes: Buffer.concat(chunks, length) }
        } finally {
          stream.destroy()
        }
      } catch (error) {
        return { status: errorCode(error) === "BlobNotFound" ? "not-found" : "unavailable" }
      }
    },
    async create(key, bytes, contentType) {
      try {
        await container.getBlockBlobClient(key).uploadData(bytes, {
          conditions: { ifNoneMatch: "*" },
          blobHTTPHeaders: { blobContentType: contentType },
        })
        return { status: "ok" }
      } catch (error) {
        const code = errorCode(error)
        return {
          status:
            code === "BlobAlreadyExists" || code === "ConditionNotMet"
              ? "already-exists"
              : "unavailable",
        }
      }
    },
    async head(key) {
      try {
        const properties = await container.getBlockBlobClient(key).getProperties()
        if (!properties.etag) return { status: "unavailable" }
        return { status: "ok", etag: properties.etag, metadata: properties.metadata ?? {} }
      } catch (error) {
        return { status: errorCode(error) === "BlobNotFound" ? "not-found" : "unavailable" }
      }
    },
    async replace(key, bytes, contentType, { condition, metadata }) {
      try {
        await container.getBlockBlobClient(key).uploadData(bytes, {
          conditions: condition,
          metadata,
          blobHTTPHeaders: { blobContentType: contentType },
        })
        return { status: "ok" }
      } catch (error) {
        const code = errorCode(error)
        // If-Match on a deleted blob fails as not found rather than as a precondition failure.
        return {
          status:
            statusCode(error) === 412 ||
            code === "ConditionNotMet" ||
            code === "BlobAlreadyExists" ||
            code === "BlobNotFound"
              ? "condition-failed"
              : "unavailable",
        }
      }
    },
    async list(prefix) {
      try {
        const keys: string[] = []
        for await (const blob of container.listBlobsFlat({ prefix })) keys.push(blob.name)
        return { status: "ok", keys }
      } catch {
        return { status: "unavailable" }
      }
    },
    async delete(key) {
      try {
        await container.getBlockBlobClient(key).delete()
        return { status: "ok" }
      } catch (error) {
        return { status: errorCode(error) === "BlobNotFound" ? "not-found" : "unavailable" }
      }
    },
  }
}
