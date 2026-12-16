import { expect, it } from "vitest"

import type { DeploymentConfig } from "../../../installer/types.ts"
import { findMissingAccess } from "./index.ts"

const config: DeploymentConfig = {
  version: 1,
  cloud: "azure",
  name: "test-hub",
  owner: "test-team",
  azure: {
    subscriptionId: "00000000-0000-0000-0000-000000000001",
    tenantId: "00000000-0000-0000-0000-000000000002",
    location: "eastus2",
    resourceGroup: "test-hub-group",
  },
}

function permissions(byScope: (scope: string) => unknown, groups: string[] = []) {
  return async (...args: string[]) => {
    if (args.slice(0, 2).join(" ") === "group exists")
      return JSON.stringify(groups.includes(args[args.indexOf("--name") + 1]!))
    const url = args[args.indexOf("--url") + 1]!
    return JSON.stringify({
      value: byScope(url.replace(/\/providers\/Microsoft\.Authorization\/permissions\?.*$/, "")),
    })
  }
}

it("accepts wildcard roles granted through groups or parent scopes", async () => {
  const azure = permissions(() => [
    { actions: ["*"], notActions: [] },
    {
      dataActions: [
        "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/*",
        "Microsoft.KeyVault/vaults/secrets/*",
      ],
    },
  ])

  expect(await findMissingAccess({ azure, config })).toEqual([])
})

it("names the role and scope for missing data access and honors excluded actions", async () => {
  const azure = permissions((scope) =>
    scope.endsWith("/resourceGroups/test-hub-group")
      ? [{ actions: ["*"], notActions: ["Microsoft.Authorization/*/Write"] }]
      : [{ actions: ["*"], dataActions: scope.includes("Microsoft.KeyVault") ? [] : ["*"] }],
  )

  const missing = await findMissingAccess({ azure, config })

  expect(missing).toEqual([
    expect.stringMatching(
      /^Key Vault Secrets Officer on .*\/vaults\/replica-[a-f0-9]{10}: missing .*getSecret/,
    ),
    expect.stringMatching(
      /^Owner, or Contributor plus .* on .*\/resourceGroups\/test-hub-group: missing Microsoft\.Authorization\/roleAssignments\/write\.$/,
    ),
  ])
})

it("reports a scope whose access could not be read instead of assuming it is granted", async () => {
  const azure = async () => {
    throw new Error("AuthorizationFailed")
  }

  const missing = await findMissingAccess({ azure, config })

  expect(missing.length).toBeGreaterThan(0)
  expect(missing.every((entry) => entry.endsWith("your access there could not be read."))).toBe(
    true,
  )
})

it("checks an existing reader group even when its feature is off", async () => {
  const azure = permissions(
    (scope) =>
      scope.endsWith("/resourceGroups/test-hub-share")
        ? [{ actions: ["*/read"] }]
        : [{ actions: ["*"], dataActions: ["*"] }],
    ["test-hub-share"],
  )

  const missing = await findMissingAccess({
    azure,
    config: { ...config, publicShare: { reader: "off" } },
  })

  expect(missing).toEqual([
    expect.stringMatching(
      /^Owner, or Contributor plus .* on .*\/resourceGroups\/test-hub-share: missing/,
    ),
  ])
})

it("asks for subscription rights to create a reader group the first time its feature is turned on", async () => {
  const azure = permissions((scope) =>
    scope.endsWith("/00000000-0000-0000-0000-000000000001")
      ? [{ actions: ["*/read"] }]
      : [{ actions: ["*"], dataActions: ["*"] }],
  )

  const missing = await findMissingAccess({
    azure,
    config: {
      ...config,
      privatePreview: { reader: "on", inline: false, publishing: false, writerRepositoryIds: [] },
    },
  })

  expect(missing).toEqual([
    expect.stringMatching(
      /on the subscription, to create resource group test-hub-preview, on \/subscriptions\/.*: missing Microsoft\.Resources\/subscriptions\/resourceGroups\/write/,
    ),
  ])
})

it("requires nothing for a reader group that doesn't exist and isn't being turned on", async () => {
  const scopes: string[] = []
  const azure = async (...args: string[]) => {
    if (args[0] === "group") return "false"
    scopes.push(args[args.indexOf("--url") + 1]!)
    return JSON.stringify({ value: [{ actions: ["*"], dataActions: ["*"] }] })
  }

  expect(
    await findMissingAccess({ azure, config: { ...config, publicShare: { reader: "removed" } } }),
  ).toEqual([])
  expect(scopes.some((scope) => scope.includes("-share"))).toBe(false)
})

it("asks for subscription rights when publishing turns on the private prototype service with its reader off", async () => {
  const azure = permissions((scope) =>
    scope.endsWith("/00000000-0000-0000-0000-000000000001")
      ? [{ actions: ["*/read"] }]
      : [{ actions: ["*"], dataActions: ["*"] }],
  )

  const missing = await findMissingAccess({
    azure,
    config: {
      ...config,
      privatePreview: {
        reader: "off",
        inline: false,
        publishing: true,
        writerRepositoryIds: ["123"],
      },
    },
  })

  expect(missing).toEqual([expect.stringMatching(/to create resource group test-hub-preview/)])
})

it("requires the registry's build actions only when a build in Azure was chosen", async () => {
  const azure = permissions((scope) =>
    scope.endsWith("-foundation")
      ? [
          {
            actions: [
              "Microsoft.ContainerRegistry/registries/write",
              "Microsoft.KeyVault/vaults/write",
              "Microsoft.Authorization/roleAssignments/write",
            ],
          },
        ]
      : [{ actions: ["*"], dataActions: ["*"] }],
  )

  expect(await findMissingAccess({ azure, config })).toEqual([])
  expect(await findMissingAccess({ azure, config, imageBuild: "registry" })).toEqual([
    expect.stringMatching(
      /-foundation: missing Microsoft\.ContainerRegistry\/registries\/scheduleRun\/action, .*runs\/read/,
    ),
  ])
})
