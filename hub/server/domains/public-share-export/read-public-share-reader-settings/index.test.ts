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
  ])("refuses to start with the Hub setting %s", (name) => {
    expect(() => readPublicShareReaderSettings({ ...environment, [name]: "" })).toThrow(name)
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
})
