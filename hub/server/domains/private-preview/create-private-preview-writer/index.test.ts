import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { withArtifactDirectory } from "../../../integrations/filesystem/with-artifact-directory"
import { createArtifactStorage } from "../../artifacts/create-artifact-storage"
import type { ArtifactStorage } from "../../artifacts/create-artifact-storage/types"
import { createPrivatePreviewWriter } from "."

vi.mock("../../../integrations/filesystem/with-artifact-directory", () => ({
  withArtifactDirectory: vi.fn(),
}))
vi.mock("../../artifacts/create-artifact-storage", () => ({
  createArtifactStorage: vi.fn(),
}))

describe("createPrivatePreviewWriter()", () => {
  it("rejects two mount paths to the same directory before opening preview storage", async () => {
    const directory = await mkdtemp(join(tmpdir(), "replica-preview-mount-"))
    onTestFinished(() => rm(directory, { recursive: true, force: true }))
    vi.mocked(withArtifactDirectory).mockImplementation((_mount, read) => read(directory))
    const { storage } = createPrivatePreviewWriter(
      {
        defaultRepositoryIds: ["901"],
        storage: { provider: "filesystem", directory: "/private-previews" },
        sourceDirectory: "/artifacts",
      },
      "901",
    )

    await expect(storage.write("preview-key", Uint8Array.of(42))).rejects.toThrow(
      /ordinary artifacts directory/,
    )
    expect(createArtifactStorage).not.toHaveBeenCalled()
  })

  it("opens the Azure destination only on first use and shares it between concurrent operations", async () => {
    const destination = {
      provider: "azure-blob" as const,
      accountUrl: "https://previewtest.blob.core.windows.net",
      container: "private-dist",
    }
    const bytes = Uint8Array.of(42)
    const read = vi.fn<ArtifactStorage["read"]>().mockResolvedValue({ status: "ok", bytes })
    const write = vi.fn<ArtifactStorage["write"]>().mockResolvedValue({ status: "ok" })
    vi.mocked(createArtifactStorage).mockResolvedValue({
      isReady: vi.fn(),
      read,
      write,
      delete: vi.fn(),
    })
    const { storage } = createPrivatePreviewWriter(
      { defaultRepositoryIds: ["901"], storage: destination },
      "901",
    )
    expect(createArtifactStorage).not.toHaveBeenCalled()

    await expect(
      Promise.all([
        storage.read("retained-key"),
        storage.write("preview-key", bytes, "verify-existing"),
      ]),
    ).resolves.toEqual([{ status: "ok", bytes }, { status: "ok" }])

    expect(createArtifactStorage).toHaveBeenCalledExactlyOnceWith(destination)
    expect(read).toHaveBeenCalledExactlyOnceWith("retained-key")
    expect(write).toHaveBeenCalledExactlyOnceWith("preview-key", bytes, "verify-existing")
  })
})
