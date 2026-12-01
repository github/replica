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

  it("overwrites policies without a precondition and reports failures as unavailable", async () => {
    const storage = createPublicShareExportStorage(settings)
    mocks.uploadData
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(failure("AuthorizationFailure"))

    expect(await storage.replace(key, Buffer.from("{}"), "application/json")).toEqual({
      status: "ok",
    })
    expect(await storage.replace(key, Buffer.from("{}"), "application/json")).toEqual({
      status: "unavailable",
    })
    expect(mocks.uploadData).toHaveBeenCalledWith(Buffer.from("{}"), {
      blobHTTPHeaders: { blobContentType: "application/json" },
    })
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
