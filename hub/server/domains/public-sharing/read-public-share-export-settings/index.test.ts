import { describe, expect, it } from "vitest"

import { PublicSharingConfigurationError } from "../errors"
import { readPublicShareExportSettings } from "."

const enabled = {
  HUB_APPLICATION_ORIGIN: "https://replica.example.com",
  HUB_PUBLIC_SHARE_ENABLED: "true",
  HUB_PUBLIC_SHARE_ORIGIN: "https://reader.blue-sky.eastus.azurecontainerapps.io",
  HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "replicashares",
  HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
}

function refusal(environment: Record<string, string | undefined>) {
  try {
    readPublicShareExportSettings(environment)
  } catch (error) {
    expect(error).toBeInstanceOf(PublicSharingConfigurationError)
    return (error as Error).message
  }
  throw new Error("Expected the settings to be refused.")
}

describe("readPublicShareExportSettings()", () => {
  it("stays off by default and refuses settings without an explicit opt-in", () => {
    expect(readPublicShareExportSettings({})).toBeUndefined()
    expect(readPublicShareExportSettings({ HUB_PUBLIC_SHARE_ENABLED: "false" })).toBeUndefined()
    expect(refusal({ ...enabled, HUB_PUBLIC_SHARE_ENABLED: undefined })).toMatch(/explicitly/)
    expect(refusal({ ...enabled, HUB_PUBLIC_SHARE_ENABLED: "yes" })).toMatch(/true or false/)
  })

  it("reads a complete configuration with Hub's managed identity", () => {
    expect(readPublicShareExportSettings({ ...enabled, AZURE_CLIENT_ID: "client" })).toEqual({
      mode: "enabled",
      origin: "https://reader.blue-sky.eastus.azurecontainerapps.io",
      storage: {
        accountUrl: "https://replicashares.blob.core.windows.net",
        container: "public-share-exports",
        managedIdentityClientId: "client",
      },
      sharedSite: false,
    })
  })

  it("drains with sharing off and only the export storage set", () => {
    expect(
      readPublicShareExportSettings({
        HUB_APPLICATION_ORIGIN: "https://hub.red.azurecontainerapps.io",
        HUB_PUBLIC_SHARE_ENABLED: "false",
        HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "replicashares",
        HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
      }),
    ).toEqual({
      mode: "drain",
      storage: {
        accountUrl: "https://replicashares.blob.core.windows.net",
        container: "public-share-exports",
      },
    })
  })

  it.each([
    { HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "replicashares" },
    { HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports" },
    {
      HUB_PUBLIC_SHARE_ORIGIN: "https://share.example.net",
      HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "replicashares",
      HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
    },
    {
      HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE: "true",
      HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "replicashares",
      HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
    },
  ])("refuses other settings while sharing is off: %o", (settings) => {
    expect(refusal({ HUB_PUBLIC_SHARE_ENABLED: "false", ...settings })).toMatch(
      /While HUB_PUBLIC_SHARE_ENABLED is false/,
    )
  })

  it.each([
    ["HUB_PUBLIC_SHARE_ORIGIN", undefined, /HUB_PUBLIC_SHARE_ORIGIN/],
    ["HUB_PUBLIC_SHARE_ORIGIN", "https://share.example.net/", /HUB_PUBLIC_SHARE_ORIGIN/],
    ["HUB_PUBLIC_SHARE_ORIGIN", "http://share.example.net", /HUB_PUBLIC_SHARE_ORIGIN/],
    ["HUB_PUBLIC_SHARE_STORAGE_ACCOUNT", undefined, /STORAGE_ACCOUNT/],
    ["HUB_PUBLIC_SHARE_STORAGE_CONTAINER", "Exports", /STORAGE_CONTAINER/],
    ["HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE", "1", /ALLOW_SHARED_SITE/],
    ["HUB_APPLICATION_ORIGIN", "http://replica.example.com", /HUB_APPLICATION_ORIGIN/],
  ])("refuses a partial or invalid %s", (key, value, message) => {
    expect(refusal({ ...enabled, [key]: value })).toMatch(message)
  })

  it.each([
    [
      "a generated Hub hostname",
      { HUB_APPLICATION_ORIGIN: "https://hub.red.azurecontainerapps.io" },
    ],
    [
      "a generated Hub hostname with a custom share domain",
      {
        HUB_APPLICATION_ORIGIN: "https://hub.red.azurecontainerapps.io",
        HUB_PUBLIC_SHARE_ORIGIN: "https://share.example.net",
      },
    ],
    ["a share origin on Hub's site", { HUB_PUBLIC_SHARE_ORIGIN: "https://share.example.com" }],
  ])("refuses %s unless the shared-site override is set", (_name, overrides) => {
    expect(refusal({ ...enabled, ...overrides })).toMatch(/generated azurecontainerapps\.io/)
    expect(
      readPublicShareExportSettings({
        ...enabled,
        ...overrides,
        HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE: "true",
      }),
    ).toMatchObject({ sharedSite: true })
  })

  it("never accepts Hub's own hostname for public shares, even with the override", () => {
    expect(
      refusal({
        ...enabled,
        HUB_PUBLIC_SHARE_ORIGIN: "https://replica.example.com",
        HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE: "true",
      }),
    ).toMatch(/different hostname/)
  })
})
