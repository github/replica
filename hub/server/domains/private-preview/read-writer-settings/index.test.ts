import { describe, expect, it } from "vitest"

import { readPrivatePreviewWriterSettings } from "."

const environment = {
  ARTIFACT_STORAGE_PROVIDER: "azure",
  AZURE_STORAGE_ACCOUNT: "previewtest",
  AZURE_STORAGE_CONTAINER: "build-artifacts",
  AZURE_CLIENT_ID: "00000000-0000-4000-8000-000000000001",
  HUB_PRIVATE_PREVIEW_WRITE_ENABLED: "true",
  HUB_PRIVATE_PREVIEW_WRITE_REPOSITORY_ID: "9007199254740993",
  HUB_PRIVATE_PREVIEW_WRITE_CONTAINER: "private-dist",
}

const filesystemEnvironment = {
  ARTIFACT_STORAGE_PROVIDER: "filesystem",
  ARTIFACT_STORAGE_DIRECTORY: "/srv/replica/artifacts",
  HUB_PRIVATE_PREVIEW_WRITE_ENABLED: "true",
  HUB_PRIVATE_PREVIEW_WRITE_REPOSITORY_ID: "901",
  HUB_PRIVATE_PREVIEW_WRITE_DIRECTORY: "/srv/replica/artifacts-private",
}

describe("readPrivatePreviewWriterSettings()", () => {
  it("keeps the exact GitHub repository ID and uses the runtime identity for the dedicated container", () => {
    expect(readPrivatePreviewWriterSettings(environment)).toEqual({
      defaultRepositoryIds: ["9007199254740993"],
      storage: {
        provider: "azure-blob",
        accountUrl: "https://previewtest.blob.core.windows.net",
        container: "private-dist",
        managedIdentityClientId: environment.AZURE_CLIENT_ID,
      },
    })
  })

  it("switches each listed repository on by default", () => {
    expect(
      readPrivatePreviewWriterSettings({
        ...environment,
        HUB_PRIVATE_PREVIEW_WRITE_REPOSITORY_ID: "901,9007199254740993",
      })?.defaultRepositoryIds,
    ).toEqual(["901", "9007199254740993"])
  })

  it.each([undefined, ""])(
    "enables publishing without a default repository list: %j",
    (repositories) => {
      expect(
        readPrivatePreviewWriterSettings({
          ...environment,
          HUB_PRIVATE_PREVIEW_WRITE_REPOSITORY_ID: repositories,
        })?.defaultRepositoryIds,
      ).toEqual([])
    },
  )

  it("uses a dedicated filesystem directory for the enabled repository", () => {
    expect(readPrivatePreviewWriterSettings(filesystemEnvironment)).toEqual({
      defaultRepositoryIds: ["901"],
      storage: { provider: "filesystem", directory: "/srv/replica/artifacts-private" },
      sourceDirectory: "/srv/replica/artifacts",
    })
  })

  it.each(["/srv/replica/artifacts/", "/srv/replica/artifacts/private", "/srv/replica"])(
    "rejects a filesystem destination that overlaps ordinary artifacts: %s",
    (directory) => {
      expect(() =>
        readPrivatePreviewWriterSettings({
          ...filesystemEnvironment,
          HUB_PRIVATE_PREVIEW_WRITE_DIRECTORY: directory,
        }),
      ).toThrow(/must not overlap/)
    },
  )

  it("rejects choosing both a Blob container and a filesystem destination", () => {
    expect(() =>
      readPrivatePreviewWriterSettings({
        ...environment,
        HUB_PRIVATE_PREVIEW_WRITE_DIRECTORY:
          filesystemEnvironment.HUB_PRIVATE_PREVIEW_WRITE_DIRECTORY,
      }),
    ).toThrow()
  })

  it("rejects a filesystem destination without a publication opt-in", () => {
    expect(() =>
      readPrivatePreviewWriterSettings({
        HUB_PRIVATE_PREVIEW_WRITE_DIRECTORY:
          filesystemEnvironment.HUB_PRIVATE_PREVIEW_WRITE_DIRECTORY,
      }),
    ).toThrow()
  })

  it("does not need usable storage settings when publishing is disabled", () => {
    expect(readPrivatePreviewWriterSettings({})).toBeUndefined()
    expect(
      readPrivatePreviewWriterSettings({
        HUB_PRIVATE_PREVIEW_WRITE_ENABLED: "false",
        HUB_PRIVATE_PREVIEW_WRITE_CONTAINER: "ignored",
      }),
    ).toBeUndefined()
  })

  it.each([
    {
      condition: "no explicit opt-in",
      overrides: { HUB_PRIVATE_PREVIEW_WRITE_ENABLED: undefined },
    },
    {
      condition: "a noncanonical repository ID",
      overrides: { HUB_PRIVATE_PREVIEW_WRITE_REPOSITORY_ID: "02001" },
    },
    {
      condition: "an empty repository entry",
      overrides: { HUB_PRIVATE_PREVIEW_WRITE_REPOSITORY_ID: "901," },
    },
    {
      condition: "a repeated repository ID",
      overrides: { HUB_PRIVATE_PREVIEW_WRITE_REPOSITORY_ID: "901,901" },
    },
    { condition: "no destination", overrides: { HUB_PRIVATE_PREVIEW_WRITE_CONTAINER: undefined } },
    {
      condition: "the source container as destination",
      overrides: { HUB_PRIVATE_PREVIEW_WRITE_CONTAINER: environment.AZURE_STORAGE_CONTAINER },
    },
  ])("rejects $condition", ({ overrides }) => {
    expect(() => readPrivatePreviewWriterSettings({ ...environment, ...overrides })).toThrow()
  })
})
