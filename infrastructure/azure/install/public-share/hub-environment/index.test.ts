import { describe, expect, it } from "vitest"

import type { PublicShareChoice } from "../../../../installer/types.ts"
import { checkPublicShareChoice, hubShareInputs, PublicShareChoiceError } from "./index.ts"

const githubSecret = (name: string) => ({
  key_vault_id:
    "/subscriptions/sample/resourceGroups/sample/providers/Microsoft.KeyVault/vaults/sample",
  secret_id: `https://sample.vault.azure.net/secrets/${name}/1`,
})
const customHub = {
  hub_application_origin: "https://replica.coreai.design",
  github_app_id: "123",
  github_client_id: "Iv23synthetic",
  github_app_installation_id: "456",
  github_provider_revision: 1,
  runtime_environment_variables: { HUB_TRUSTED_PROXY_HOPS: "1" },
  runtime_secret_references: {
    GITHUB_APP_PRIVATE_KEY_BASE64: githubSecret("github-app-private-key"),
    GITHUB_WEBHOOK_SECRET: githubSecret("github-webhook-secret"),
    GITHUB_CLIENT_SECRET: githubSecret("github-client-secret"),
  },
}
const generatedHub = {
  ...customHub,
  hub_application_origin: "https://sample-hub.example.eastus2.azurecontainerapps.io",
}
const storage = { storageAccount: "samplehubpub", storageContainer: "public-share-exports" }
const reference = {
  key_vault_id:
    "/subscriptions/sample/resourceGroups/sample/providers/Microsoft.KeyVault/vaults/sample",
  secret_id: "https://sample.vault.azure.net/secrets/share-origin/1",
}

describe("hubShareInputs", () => {
  it.each([
    [
      "sharing is on",
      {
        sharing: true,
        origin: "https://sample-hub-share.example.eastus2.azurecontainerapps.io",
        ...storage,
        allowSharedSite: false,
      },
      {
        HUB_PUBLIC_SHARE_ENABLED: "true",
        HUB_PUBLIC_SHARE_ORIGIN: "https://sample-hub-share.example.eastus2.azurecontainerapps.io",
      },
    ],
    // Hub keeps the storage settings to revoke and delete copies, but gets no link origin or override.
    [
      "sharing is off after it was on",
      { sharing: false, ...storage },
      { HUB_PUBLIC_SHARE_ENABLED: "false" },
    ],
  ] as const)(
    "replaces manually saved share values with the released ones when %s and keeps other settings",
    (_, share, released) => {
      const inputs = {
        ...customHub,
        runtime_environment_variables: {
          HUB_TRUSTED_PROXY_HOPS: "1",
          HUB_PUBLIC_SHARE_ORIGIN: "https://manual.example.net",
          HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE: "true",
        },
      }

      expect(hubShareInputs(inputs, share).runtime_environment_variables).toEqual({
        HUB_TRUSTED_PROXY_HOPS: "1",
        ...released,
        HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "samplehubpub",
        HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
      })
    },
  )

  it("blocks a wizard-owned share setting saved as a Key Vault reference", () => {
    const inputs = {
      ...customHub,
      runtime_secret_references: {
        ...customHub.runtime_secret_references,
        HUB_PUBLIC_SHARE_ORIGIN: reference,
      },
    }

    expect(() => hubShareInputs(inputs)).toThrow(/Key Vault references for HUB_PUBLIC_SHARE_ORIGIN/)
  })
})

describe("checkPublicShareChoice", () => {
  it.each([
    ["off", { reader: "off" }],
    ["removed", { reader: "removed" }],
  ] as const)(
    "never blocks turning sharing %s, even for a Hub on its generated hostname",
    (_, choice) => {
      expect(() =>
        checkPublicShareChoice(choice, generatedHub, { reader: "on", allowSharedSite: true }),
      ).not.toThrow()
    },
  )

  it.each([
    ["Hub has no origin", { reader: "on" }, {}, /needs Hub's origin/],
    [
      "Hub uses its generated hostname without the override",
      { reader: "on" },
      generatedHub,
      /generated hostname/,
    ],
    [
      "the override is saved for a Hub on a custom domain",
      { reader: "on", allowSharedSite: true },
      customHub,
      /shared-site override/,
    ],
    [
      "the share hostname may be the same site as Hub",
      { reader: "on", hostname: "share.coreai.design" },
      customHub,
      /same site/,
    ],
    [
      "the share hostname shares Hub's generated site",
      { reader: "on", hostname: "share.eastus2.azurecontainerapps.io", allowSharedSite: true },
      generatedHub,
      /same site/,
    ],
  ] as [string, PublicShareChoice, object, RegExp][])(
    "blocks turning sharing on when %s",
    (_, choice, inputs, message) => {
      expect(() => checkPublicShareChoice(choice, inputs)).toThrow(PublicShareChoiceError)
      expect(() => checkPublicShareChoice(choice, inputs)).toThrow(message)
    },
  )

  it.each([
    [
      "a custom domain under another registered domain",
      { reader: "on", hostname: "share.coreai.net" },
      customHub,
    ],
    [
      "the non-production override for a generated Hub",
      { reader: "on", allowSharedSite: true },
      generatedHub,
    ],
  ] as [string, PublicShareChoice, object][])("accepts %s", (_, choice, inputs) => {
    expect(() => checkPublicShareChoice(choice, inputs)).not.toThrow()
  })

  it("blocks changing the share hostname while sharing stays on", () => {
    const previous: PublicShareChoice = { reader: "on", hostname: "share.coreai.net" }

    expect(() =>
      checkPublicShareChoice({ reader: "on", hostname: "links.coreai.net" }, customHub, previous),
    ).toThrow(/Changing or removing its custom hostname/)
  })
})
