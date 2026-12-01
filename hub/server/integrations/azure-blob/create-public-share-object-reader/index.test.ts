import { Readable } from "node:stream"
import { describe, expect, it, vi } from "vitest"

import { createPublicShareBlobObjectReader } from "."

const { download } = vi.hoisted(() => ({ download: vi.fn() }))
vi.mock("@azure/storage-blob", () => ({
  BlobServiceClient: class {
    getContainerClient() {
      return { getBlockBlobClient: () => ({ download }) }
    }
  },
}))

const settings = { accountUrl: "https://example.blob.core.windows.net", container: "shares" }

describe("createPublicShareBlobObjectReader()", () => {
  it.each([
    ["BlobNotFound", "not-found"],
    ["AuthorizationPermissionMismatch", "unavailable"],
  ])("returns %s as %s", async (errorCode, status) => {
    download.mockRejectedValueOnce({ statusCode: 404, details: { errorCode } })
    const read = createPublicShareBlobObjectReader(settings)

    await expect(read("shares/key", 12, AbortSignal.timeout(1000))).resolves.toEqual({ status })
  })

  it("reads a blob up to the maximum size and refuses a larger or overlong one", async () => {
    const read = createPublicShareBlobObjectReader(settings)
    download.mockResolvedValueOnce({
      contentLength: 5,
      readableStreamBody: Readable.from([Buffer.from("he"), Buffer.from("llo")]),
    })
    const larger = Readable.from([Buffer.from("hello!")])
    download.mockResolvedValueOnce({ contentLength: 6, readableStreamBody: larger })
    download.mockResolvedValueOnce({
      contentLength: 5,
      readableStreamBody: Readable.from([Buffer.from("hello"), Buffer.from("!")]),
    })

    await expect(read("shares/key", 5, AbortSignal.timeout(1000))).resolves.toEqual({
      status: "ok",
      bytes: Buffer.from("hello"),
    })
    await expect(read("shares/key", 5, AbortSignal.timeout(1000))).resolves.toEqual({
      status: "unavailable",
    })
    expect(larger.destroyed).toBe(true)
    await expect(read("shares/key", 5, AbortSignal.timeout(1000))).resolves.toEqual({
      status: "unavailable",
    })
  })
})
