import { Readable } from "node:stream"
import { describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  credential: vi.fn(),
  service: vi.fn(),
  container: vi.fn(),
  blob: vi.fn(),
  download: vi.fn(),
  uploadData: vi.fn(),
  delete: vi.fn(),
  getProperties: vi.fn(),
  listBlobsFlat: vi.fn(),
}))
vi.mock("@azure/identity", () => ({
  ManagedIdentityCredential: class {
    constructor(...args: unknown[]) {
      mocks.credential(...args)
    }
  },
}))
vi.mock("@azure/storage-blob", () => ({
  BlobServiceClient: class {
    constructor(...args: unknown[]) {
      mocks.service(...args)
    }
    getContainerClient(name: string) {
      mocks.container(name)
      return {
        listBlobsFlat: mocks.listBlobsFlat,
        getBlockBlobClient: (key: string) => {
          mocks.blob(key)
          return mocks
        },
      }
    }
  },
}))

import { createPublicShareExportStorage } from "."

const settings = {
  accountUrl: "https://exports.blob.core.windows.net",
  container: "public-share-exports",
  managedIdentityClientId: "hub-identity",
}
const key = "shares/6f2c0b1e-8d3a-4c5b-9e7f-0a1b2c3d4e5f/policy.json"

function failure(errorCode: string) {
  return Object.assign(new Error(errorCode), { details: { errorCode } })
}

describe("createPublicShareExportStorage()", () => {
  it("uses Hub's managed identity on the export container", () => {
    createPublicShareExportStorage(settings)

    expect(mocks.credential).toHaveBeenCalledExactlyOnceWith({ clientId: "hub-identity" })
    expect(mocks.service).toHaveBeenCalledWith(settings.accountUrl, expect.anything())
    expect(mocks.container).toHaveBeenCalledExactlyOnceWith("public-share-exports")
  })

  it("creates objects only when none exists and reports existing objects", async () => {
    const storage = createPublicShareExportStorage(settings)
    mocks.uploadData.mockResolvedValueOnce({}).mockRejectedValueOnce(failure("BlobAlreadyExists"))

    expect(await storage.create(key, Buffer.from("{}"), "application/json")).toEqual({
      status: "ok",
    })
    expect(await storage.create(key, Buffer.from("{}"), "application/json")).toEqual({
      status: "already-exists",
    })
    expect(mocks.uploadData).toHaveBeenCalledWith(Buffer.from("{}"), {
      conditions: { ifNoneMatch: "*" },
      blobHTTPHeaders: { blobContentType: "application/json" },
    })
  })

  it("overwrites policies only while the stored version still matches", async () => {
    const storage = createPublicShareExportStorage(settings)
    const options = { condition: { ifMatch: "0x1" }, metadata: { revision: "2" } }
    mocks.uploadData
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(Object.assign(failure("ConditionNotMet"), { statusCode: 412 }))
      .mockRejectedValueOnce(failure("BlobNotFound"))
      .mockRejectedValueOnce(failure("AuthorizationFailure"))

    for (const status of ["ok", "condition-failed", "condition-failed", "unavailable"]) {
      expect(await storage.replace(key, Buffer.from("{}"), "application/json", options)).toEqual({
        status,
      })
    }
    expect(mocks.uploadData).toHaveBeenCalledWith(Buffer.from("{}"), {
      conditions: { ifMatch: "0x1" },
      metadata: { revision: "2" },
      blobHTTPHeaders: { blobContentType: "application/json" },
    })
  })

  it("reads an object's version tag and metadata without downloading it", async () => {
    const storage = createPublicShareExportStorage(settings)
    mocks.getProperties
      .mockResolvedValueOnce({ etag: "0x2", metadata: { revision: "3" } })
      .mockRejectedValueOnce(failure("BlobNotFound"))
      .mockRejectedValueOnce(failure("ServerBusy"))

    expect(await storage.head(key)).toEqual({
      status: "ok",
      etag: "0x2",
      metadata: { revision: "3" },
    })
    expect(await storage.head(key)).toEqual({ status: "not-found" })
    expect(await storage.head(key)).toEqual({ status: "unavailable" })
    expect(mocks.download).not.toHaveBeenCalled()
  })

  it("lists every key under a share's prefix", async () => {
    const storage = createPublicShareExportStorage(settings)
    const prefix = "shares/6f2c0b1e-8d3a-4c5b-9e7f-0a1b2c3d4e5f/"
    mocks.listBlobsFlat
      .mockReturnValueOnce(
        Readable.from([{ name: `${prefix}policy.json` }, { name: `${prefix}files/abc` }]),
      )
      .mockReturnValueOnce(
        new Readable({
          objectMode: true,
          read() {
            this.destroy(failure("AuthorizationPermissionMismatch"))
          },
        }),
      )

    expect(await storage.list(prefix)).toEqual({
      status: "ok",
      keys: [`${prefix}policy.json`, `${prefix}files/abc`],
    })
    expect(await storage.list(prefix)).toEqual({ status: "unavailable" })
    expect(mocks.listBlobsFlat).toHaveBeenCalledWith({ prefix })
  })

  it("reads complete objects within the size limit", async () => {
    const storage = createPublicShareExportStorage(settings)
    mocks.download
      .mockResolvedValueOnce({
        contentLength: 4,
        readableStreamBody: Readable.from([Buffer.from("data")]),
      })
      .mockResolvedValueOnce({
        contentLength: 9,
        readableStreamBody: Readable.from([Buffer.from("too large")]),
      })
      .mockResolvedValueOnce({
        contentLength: 4,
        readableStreamBody: Readable.from([Buffer.from("da")]),
      })
      .mockRejectedValueOnce(failure("BlobNotFound"))

    expect(await storage.read(key, 4)).toEqual({ status: "ok", bytes: Buffer.from("data") })
    expect(await storage.read(key, 4)).toEqual({ status: "unavailable" })
    expect(await storage.read(key, 4)).toEqual({ status: "unavailable" })
    expect(await storage.read(key, 4)).toEqual({ status: "not-found" })
  })

  it("deletes objects and distinguishes missing ones", async () => {
    const storage = createPublicShareExportStorage(settings)
    mocks.delete
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(failure("BlobNotFound"))
      .mockRejectedValueOnce(failure("ServerBusy"))

    expect(await storage.delete(key)).toEqual({ status: "ok" })
    expect(await storage.delete(key)).toEqual({ status: "not-found" })
    expect(await storage.delete(key)).toEqual({ status: "unavailable" })
    expect(mocks.blob).toHaveBeenCalledWith(key)
  })
})
