import { expect, it } from "vitest"

import { parseSharedRecord } from "./index.ts"

const config = {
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
const record = (runtime: Record<string, string>) => ({
  version: 1,
  revision: 1,
  updatedAt: "2026-11-29T18:02:11.000Z",
  updatedBy: "first@example.com",
  config,
  terraformInputs: {
    subscription_id: config.azure.subscriptionId,
    name: config.name,
    owner: config.owner,
    location: config.azure.location,
    resource_group_name: config.azure.resourceGroup,
    image: `registry.azurecr.io/replica-hub@sha256:${"a".repeat(64)}`,
    deploy_hub: true,
    runtime_database_secret: {
      key_vault_id: "vault",
      secret_id: `https://vault.vault.azure.net/secrets/runtime/${"a".repeat(32)}`,
    },
    setup_database_secret: {
      key_vault_id: "vault",
      secret_id: `https://vault.vault.azure.net/secrets/setup/${"b".repeat(32)}`,
    },
    runtime_environment_variables: runtime,
  },
})
const target = { name: "test-hub", subscriptionId: config.azure.subscriptionId }

it("accepts secret-free shared inputs", async () => {
  await expect(
    parseSharedRecord(record({ HUB_TRUSTED_PROXY_HOPS: "1" }), target),
  ).resolves.toMatchObject({ revision: 1 })
})

it("rejects shared inputs that carry a credential as a plain setting", async () => {
  await expect(
    parseSharedRecord(record({ SERVICE_API_KEY: "not-a-reference" }), target),
  ).rejects.toThrow(/Terraform inputs do not pass installation input validation/)
})

it("rejects shared inputs that name another installation", async () => {
  await expect(parseSharedRecord(record({}), { ...target, name: "other-hub" })).rejects.toThrow(
    /different installation/,
  )
})
