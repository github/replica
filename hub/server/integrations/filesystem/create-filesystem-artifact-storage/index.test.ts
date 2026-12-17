import { randomUUID } from "node:crypto"
import type * as fs from "node:fs/promises"
import { mkdir, readFile, rm } from "node:fs/promises"
import { resolve } from "node:path"
import { describe, expect, it, onTestFinished, vi } from "vitest"

const mocks = vi.hoisted(() => ({ unlink: vi.fn() }))
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof fs>()),
  unlink: mocks.unlink,
}))

import { createFilesystemArtifactStorage } from "."

describe("createFilesystemArtifactStorage()", () => {
  async function createDirectory() {
    const directory = resolve(`server/integrations/filesystem/.storage-test-${randomUUID()}`)
    await mkdir(directory)
    onTestFinished(() => rm(directory, { recursive: true, force: true }))
    return directory
  }

  it("preserves committed writes and publication failures when staging cleanup fails", async () => {
    const directory = await createDirectory()
    const reportCleanupFailure = vi.fn()
    // Other platforms lack /proc/self/fd and need a directory the caller trusts.
    const storage = await createFilesystemArtifactStorage(directory, 3, reportCleanupFailure, {
      allowUnpinnedDirectory: true,
    })
    mocks.unlink.mockRejectedValue(new Error("Private filesystem diagnostics"))

    expect(await storage.write("key", Uint8Array.of(1, 2))).toEqual({ status: "ok" })
    expect(await readFile(`${directory}/key`)).toEqual(Buffer.from([1, 2]))
    expect(reportCleanupFailure).toHaveBeenCalledTimes(1)

    expect(await storage.write("key", Uint8Array.of(3))).toEqual({ status: "already-exists" })
    expect(await readFile(`${directory}/key`)).toEqual(Buffer.from([1, 2]))
    expect(reportCleanupFailure).toHaveBeenCalledTimes(2)
    expect(reportCleanupFailure.mock.calls).toEqual([[], []])
  })

  it("keeps keys that differ only by case separate on other platforms", async () => {
    const directory = await createDirectory()
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!
    Object.defineProperty(process, "platform", { value: "darwin" })
    onTestFinished(() => {
      Object.defineProperty(process, "platform", platform)
    })
    const { unlink } = await vi.importActual<typeof fs>("node:fs/promises")
    mocks.unlink.mockImplementation(unlink)
    const storage = await createFilesystemArtifactStorage(directory, 3, vi.fn(), {
      allowUnpinnedDirectory: true,
    })

    expect(await storage.write("key", Uint8Array.of(1))).toEqual({ status: "ok" })
    expect(await storage.write("KEY", Uint8Array.of(2))).toEqual({ status: "ok" })
    expect(await storage.read("key")).toEqual({ status: "ok", bytes: Uint8Array.of(1) })
    expect(await storage.read("KEY")).toEqual({ status: "ok", bytes: Uint8Array.of(2) })

    expect(await storage.delete("KEY")).toEqual({ status: "ok" })
    expect(await storage.read("KEY")).toEqual({ status: "not-found" })
    expect(await storage.read("key")).toEqual({ status: "ok", bytes: Uint8Array.of(1) })
  })
})
