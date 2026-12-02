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

function permissions(byScope: (scope: string) => unknown) {
  return async (...args: string[]) => {
    const url = args[args.indexOf("--url") + 1]!
    return JSON.stringify({ value: byScope(url.replace(/\/providers\/Microsoft\.Authorization\/permissions\?.*$/, "")) })
  }
}

it("accepts wildcard roles granted through groups or parent scopes", async () => {
  const azure = permissions(() => [
    { actions: ["*"], notActions: [] },
    { dataActions: ["Microsoft.Storage/storageAccounts/blobServices/containers/blobs/*", "Microsoft.KeyVault/vaults/secrets/*"] },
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
    expect.stringMatching(/^Key Vault Secrets Officer on .*\/vaults\/replica-[a-f0-9]{10}: missing .*getSecret/),
    expect.stringMatching(/^Owner, or Contributor plus .* on .*\/resourceGroups\/test-hub-group: missing Microsoft\.Authorization\/roleAssignments\/write\.$/),
  ])
})

it("reports a scope whose access could not be read instead of assuming it is granted", async () => {
  const azure = async () => {
    throw new Error("AuthorizationFailed")
  }

  const missing = await findMissingAccess({ azure, config })

  expect(missing.length).toBeGreaterThan(0)
  expect(missing.every((entry) => entry.endsWith("your access there could not be read."))).toBe(true)
})

it("checks the public sharing reader's resource group when sharing is on", async () => {
  const scopes: string[] = []
  const azure = async (...args: string[]) => {
    scopes.push(args[args.indexOf("--url") + 1]!)
    return JSON.stringify({ value: [{ actions: ["*"], dataActions: ["*"] }] })
  }

  await findMissingAccess({ azure, config: { ...config, publicShare: { reader: "on" } } })

  expect(scopes).toContainEqual(expect.stringContaining("/resourceGroups/test-hub-share/providers/Microsoft.Authorization/permissions"))
})
