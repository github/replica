import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, expect, it, vi } from "vitest"

import { CommandExecutionError } from "../../../installer/command/index.ts"
import { privateDirectory } from "../../../installer/private-files/index.ts"
import type { DeploymentConfig } from "../../../installer/types.ts"
import { installationWorkspace } from "../../../installer/workspace/index.ts"
import type { SharedRecord } from "../../install/types.ts"
import { sharePostSetupInputs } from "./index.ts"

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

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
const vaultId =
  "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/foundation/providers/Microsoft.KeyVault/vaults/vault"
const inputs = {
  subscription_id: config.azure.subscriptionId,
  name: config.name,
  owner: config.owner,
  location: config.azure.location,
  resource_group_name: config.azure.resourceGroup,
  image: `registry.azurecr.io/replica-hub@sha256:${"a".repeat(64)}`,
  deploy_hub: true,
  runtime_database_secret: {
    key_vault_id: vaultId,
    secret_id: `https://vault.vault.azure.net/secrets/runtime/${"a".repeat(32)}`,
  },
  setup_database_secret: {
    key_vault_id: vaultId,
    secret_id: `https://vault.vault.azure.net/secrets/setup/${"b".repeat(32)}`,
  },
  runtime_environment_variables: { HUB_TRUSTED_PROXY_HOPS: "1" },
}
const loaded = (
  terraformInputs: Record<string, unknown>,
): { record: SharedRecord; etag: string } => ({
  etag: '"v1"',
  record: {
    version: 1,
    revision: 1,
    updatedAt: "2026-11-29T18:02:11.000Z",
    updatedBy: "first@example.com",
    config,
    terraformInputs,
  },
})

async function scenario(saved: Record<string, unknown>, { conflict = false } = {}) {
  const directory = await mkdtemp(join(process.cwd(), ".replica-share-"))
  directories.push(directory)
  const workspace = installationWorkspace(config, directory)
  await privateDirectory(workspace)
  await writeFile(join(workspace, "installation.tfvars.json"), JSON.stringify(saved), {
    mode: 0o600,
  })
  const uploads: string[][] = []
  const azure = vi.fn(async (...args: string[]) => {
    const operation = args.slice(0, 3).join(" ")
    if (operation === "account show")
      return JSON.stringify({ user: { name: "second@example.com" } })
    if (operation === "storage blob upload") {
      uploads.push(args)
      if (conflict) throw new CommandExecutionError("ConditionNotMet", false, 1)
      return JSON.stringify({ etag: '"v2"' })
    }
    if (operation === "storage blob exists") return JSON.stringify({ exists: true })
    if (operation === "storage blob show") return JSON.stringify('"someone-else"')
    throw new Error(`Unexpected ${args.join(" ")}`)
  })
  const marker = () =>
    readFile(join(workspace, "shared-inputs-base.json"), "utf8").catch(() => undefined)
  return { path: join(directory, "installation.json"), azure, uploads, marker }
}

it("doesn't publish inputs that match the version post-setup loaded", async () => {
  const s = await scenario(inputs)

  expect(
    await sharePostSetupInputs(
      { azure: s.azure },
      { path: s.path, config, loaded: loaded(inputs) },
    ),
  ).toBe("Shared inputs are unchanged.")
  expect(s.uploads).toEqual([])
})

it("publishes changed inputs conditionally and records the new version as this machine's base", async () => {
  const changed = { ...inputs, runtime_environment_variables: { HUB_TRUSTED_PROXY_HOPS: "2" } }
  const s = await scenario(changed)

  expect(
    await sharePostSetupInputs(
      { azure: s.azure },
      { path: s.path, config, loaded: loaded(inputs) },
    ),
  ).toBe("Shared inputs updated to revision 2.")
  expect(s.uploads[0]).toEqual(expect.arrayContaining(["--if-match", '"v1"']))
  expect(JSON.parse((await s.marker())!)).toMatchObject({ etag: '"v2"', revision: 2 })
})

it("leaves this machine's base unchanged when someone else published first", async () => {
  const changed = { ...inputs, runtime_environment_variables: { HUB_TRUSTED_PROXY_HOPS: "2" } }
  const s = await scenario(changed, { conflict: true })

  await expect(
    sharePostSetupInputs({ azure: s.azure }, { path: s.path, config, loaded: loaded(inputs) }),
  ).rejects.toThrow(/changed after this run loaded them/)
  expect(await s.marker()).toBeUndefined()
})
