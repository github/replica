import { ManagedIdentityCredential } from "@azure/identity"
import { BlobServiceClient } from "@azure/storage-blob"

type ReadResult =
  { status: "ok"; bytes: Buffer } | { status: "not-found" } | { status: "unavailable" }

/** Reads public export objects by exact name with the reader's read-only managed identity. */
export function createPublicShareBlobObjectReader(settings: {
  accountUrl: string
  container: string
  managedIdentityClientId?: string
}) {
  const identity = settings.managedIdentityClientId
    ? new ManagedIdentityCredential({ clientId: settings.managedIdentityClientId })
    : new ManagedIdentityCredential()
  const container = new BlobServiceClient(settings.accountUrl, identity).getContainerClient(
    settings.container,
  )
  return async (key: string, maximumBytes: number, signal: AbortSignal): Promise<ReadResult> => {
    try {
      const response = await container
        .getBlockBlobClient(key)
        .download(0, undefined, { abortSignal: signal })
      const stream = response.readableStreamBody
      if (!stream) return { status: "unavailable" }
      try {
        const length = response.contentLength
        if (length === undefined || length > maximumBytes) return { status: "unavailable" }
        const bytes = Buffer.alloc(length)
        let offset = 0
        for await (const chunk of stream) {
          signal.throwIfAborted()
          const part = Buffer.from(chunk as Uint8Array)
          if (offset + part.byteLength > length) return { status: "unavailable" }
          part.copy(bytes, offset)
          offset += part.byteLength
        }
        if (offset !== length) return { status: "unavailable" }
        return { status: "ok", bytes }
      } finally {
        stream.destroy()
      }
    } catch (error) {
      const code = (error as { details?: { errorCode?: string } } | null)?.details?.errorCode
      return code === "BlobNotFound" ? { status: "not-found" } : { status: "unavailable" }
    }
  }
}
