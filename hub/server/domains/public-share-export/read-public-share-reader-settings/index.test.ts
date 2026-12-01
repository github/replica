import { readFileSync } from "node:fs"

import { describe, expect, it } from "vitest"

import { readPublicShareReaderSettings } from "."

const environment = {
  PUBLIC_SHARE_GENERATED_ORIGIN: "https://reader.example.azurecontainerapps.io",
  PUBLIC_SHARE_TRUSTED_PROXY_HOPS: "1",
  PUBLIC_SHARE_STORAGE_PROVIDER: "filesystem",
  PUBLIC_SHARE_STORAGE_DIRECTORY: "/srv/public-shares",
}

describe("readPublicShareReaderSettings()", () => {
  it("reads the reader's own settings", () => {
    expect(readPublicShareReaderSettings(environment)).toEqual({
      origins: ["https://reader.example.azurecontainerapps.io"],
      trustedProxyHops: 1,
      storage: { provider: "filesystem", directory: "/srv/public-shares" },
    })
  })

  it("reads Azure export storage with an optional managed identity", () => {
    const azure = {
      PUBLIC_SHARE_GENERATED_ORIGIN: environment.PUBLIC_SHARE_GENERATED_ORIGIN,
      PUBLIC_SHARE_TRUSTED_PROXY_HOPS: "10",
      PUBLIC_SHARE_STORAGE_PROVIDER: "azure",
      PUBLIC_SHARE_STORAGE_ACCOUNT: "replicashares01",
      PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
    }
    expect(readPublicShareReaderSettings(azure)).toEqual({
      origins: [environment.PUBLIC_SHARE_GENERATED_ORIGIN],
      trustedProxyHops: 10,
      storage: {
        provider: "azure",
        accountUrl: "https://replicashares01.blob.core.windows.net",
        container: "public-share-exports",
      },
    })
    const clientId = "0b7a3c1e-5f2d-4a8b-9c6e-1d2f3a4b5c6d"
    expect(
      readPublicShareReaderSettings({ ...azure, AZURE_CLIENT_ID: clientId }).storage,
    ).toMatchObject({ managedIdentityClientId: clientId })
  })

  const azureStorage = {
    PUBLIC_SHARE_STORAGE_PROVIDER: "azure",
    PUBLIC_SHARE_STORAGE_ACCOUNT: "replicashares01",
    PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
    PUBLIC_SHARE_STORAGE_DIRECTORY: undefined,
  }
  it.each([
    ["no proxy hops", { PUBLIC_SHARE_TRUSTED_PROXY_HOPS: "0" }, "PUBLIC_SHARE_TRUSTED_PROXY_HOPS"],
    ["11 proxy hops", { PUBLIC_SHARE_TRUSTED_PROXY_HOPS: "11" }, "PUBLIC_SHARE_TRUSTED_PROXY_HOPS"],
    ["no provider", { PUBLIC_SHARE_STORAGE_PROVIDER: undefined }, "PUBLIC_SHARE_STORAGE_PROVIDER"],
    ["a relative directory", { PUBLIC_SHARE_STORAGE_DIRECTORY: "srv" }, "absolute directory"],
    [
      "Azure settings beside a directory",
      { PUBLIC_SHARE_STORAGE_ACCOUNT: "replicashares01" },
      "does not accept Azure settings",
    ],
    [
      "a directory beside Azure storage",
      { ...azureStorage, PUBLIC_SHARE_STORAGE_DIRECTORY: "/srv" },
      "does not accept PUBLIC_SHARE_STORAGE_DIRECTORY",
    ],
    [
      "an invalid account",
      { ...azureStorage, PUBLIC_SHARE_STORAGE_ACCOUNT: "Replica.Shares" },
      "PUBLIC_SHARE_STORAGE_ACCOUNT",
    ],
    [
      "an invalid container",
      { ...azureStorage, PUBLIC_SHARE_STORAGE_CONTAINER: "shares--1" },
      "PUBLIC_SHARE_STORAGE_CONTAINER",
    ],
    [
      "an invalid managed identity",
      { ...azureStorage, AZURE_CLIENT_ID: "not-a-uuid" },
      "AZURE_CLIENT_ID",
    ],
  ])("refuses %s", (_case, change, message) => {
    expect(() => readPublicShareReaderSettings({ ...environment, ...change })).toThrow(message)
  })

  it("adds an optional custom origin after the generated one", () => {
    expect(
      readPublicShareReaderSettings({
        ...environment,
        PUBLIC_SHARE_CUSTOM_ORIGIN: "https://share.example.net",
      }).origins,
    ).toEqual(["https://reader.example.azurecontainerapps.io", "https://share.example.net"])
    expect(() =>
      readPublicShareReaderSettings({
        ...environment,
        PUBLIC_SHARE_CUSTOM_ORIGIN: environment.PUBLIC_SHARE_GENERATED_ORIGIN,
      }),
    ).toThrow("must differ")
  })

  it.each([
    "HUB_SESSION_SECRET",
    "DATABASE_URL",
    "TEST_DATABASE_URL",
    "ARTIFACT_STORAGE_PROVIDER",
    "AZURE_STORAGE_CONNECTION_STRING",
    "GITHUB_APP_PRIVATE_KEY_BASE64",
    "GITHUB_CLIENT_SECRET",
    "ENTRA_OIDC_CLIENT_SECRET",
    "REPLICA_COPILOT_TOKEN",
    "AZURE_CLIENT_SECRET",
    "PUBLIC_SHARE_ORIGIN",
    "SOME_API_TOKEN",
    "SIGNING_KEY",
    "SESSION_KEYS",
  ])("refuses to start with the Hub, unknown or credential setting %s", (name) => {
    expect(() => readPublicShareReaderSettings({ ...environment, [name]: "" })).toThrow(name)
  })

  it("starts beside system settings and the variables Azure sets for managed identities", () => {
    const system = {
      PATH: "/usr/local/bin:/usr/bin",
      HOME: "/home/node",
      NODE_VERSION: "24.11.0",
      CONTAINER_APP_NAME: "replica-share-reader",
      KUBERNETES_SERVICE_HOST: "10.0.0.1",
      IDENTITY_ENDPOINT: "http://localhost:42356/msi/token",
      IDENTITY_HEADER: "identity-header",
      MSI_ENDPOINT: "http://localhost:42356/msi/token",
      MSI_SECRET: "identity-secret",
      PORT: "8080",
      HOST: "0.0.0.0",
    }

    expect(readPublicShareReaderSettings({ ...environment, ...system })).toEqual(
      readPublicShareReaderSettings(environment),
    )
  })

  it.each([
    "http://share.example.net",
    "https://share.example.net/",
    "https://share.example.net/s",
    "share.example.net",
    "",
  ])("refuses the origin %j", (origin) => {
    for (const name of ["PUBLIC_SHARE_GENERATED_ORIGIN", "PUBLIC_SHARE_CUSTOM_ORIGIN"]) {
      expect(() => readPublicShareReaderSettings({ ...environment, [name]: origin })).toThrow(name)
    }
  })

  it("starts with the settings the Hub image sets for every process", () => {
    const dockerfile = readFileSync(new URL("../../../../Dockerfile", import.meta.url), "utf8")
    const image = Object.fromEntries(
      [...dockerfile.replaceAll("\\\n", " ").matchAll(/^ENV (.+)$/gm)].flatMap(([, line]) =>
        [...line!.matchAll(/([A-Z_][A-Z0-9_]*)=(\S*)/g)].map(([, name, value]) => [name!, value!]),
      ),
    )
    expect(Object.keys(image)).toContain("REPLICA_LEARNING_CLI")
    expect(() => readPublicShareReaderSettings({ ...image, ...environment })).not.toThrow()
  })
})
