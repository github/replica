import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { saveConfig } from "../../../../installer/config/index.ts"
import { privateDirectory } from "../../../../installer/private-files/index.ts"
import type { DeploymentConfig, InstallerUI } from "../../../../installer/types.ts"
import { installationWorkspace } from "../../../../installer/workspace/index.ts"
import * as deployment from "../../../post/deployment/index.ts"
import type { PostDeployment } from "../../../post/types.ts"
import { publishLocalInputs } from "./index.ts"

const directories: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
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
const image = `registry.azurecr.io/replica-hub@sha256:${"a".repeat(64)}`
const vaultId =
  "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/foundation/providers/Microsoft.KeyVault/vaults/vault"
const runtimeUrl = `https://vault.vault.azure.net/secrets/runtime/${"a".repeat(32)}`
const inputs = {
  subscription_id: config.azure.subscriptionId,
  name: config.name,
  owner: config.owner,
  location: config.azure.location,
  resource_group_name: config.azure.resourceGroup,
  image,
  deploy_hub: true,
  runtime_database_secret: { key_vault_id: vaultId, secret_id: runtimeUrl },
  setup_database_secret: {
    key_vault_id: vaultId,
    secret_id: `https://vault.vault.azure.net/secrets/setup/${"b".repeat(32)}`,
  },
  runtime_environment_variables: { HUB_TRUSTED_PROXY_HOPS: "1" },
}
let live: PostDeployment

beforeEach(() => {
  live = {
    appId: "app",
    appName: "test-hub-hub",
    environmentId: "environment",
    revision: "test-hub-hub--1",
    active: true,
    image,
    origin: "https://test-hub-hub.example.azurecontainerapps.io",
    customHosts: [],
    principalId: "00000000-0000-0000-0000-000000000003",
    environment: {
      NODE_ENV: "production",
      HUB_TRUSTED_PROXY_HOPS: "1",
      AZURE_KEY_VAULT_SECRET_REFERENCES: JSON.stringify({ DATABASE_URL: runtimeUrl }),
    },
  }
  vi.spyOn(deployment, "readPostDeployment").mockImplementation(async () => live)
})

async function scenario(saved: Record<string, unknown> = inputs) {
  const directory = await mkdtemp(join(process.cwd(), ".replica-publish-"))
  directories.push(directory)
  const path = join(directory, "installation.json")
  await saveConfig(path, config, { exclusive: true })
  const workspace = installationWorkspace(config, directory)
  await privateDirectory(workspace)
  await writeFile(join(workspace, "installation.tfvars.json"), JSON.stringify(saved), {
    mode: 0o600,
  })
  const uploads: unknown[] = []
  const leases: string[] = []
  let held = false
  const azure = vi.fn(async (...args: string[]) => {
    const operation = args.slice(0, 3).join(" ")
    if (operation === "storage blob lease") {
      leases.push(args[3]!)
      if (args[3] === "acquire") {
        if (held) throw new Error("Lease is held")
        held = true
        return JSON.stringify(args[args.indexOf("--proposed-lease-id") + 1])
      }
      if (args[3] === "release") held = false
      return "{}"
    }
    if (operation === "storage blob metadata") return "{}"
    if (operation === "storage blob list") return "[]"
    if (operation === "storage blob exists") return JSON.stringify({ exists: false })
    if (operation === "storage blob show")
      return JSON.stringify({ status: "unlocked", state: "available" })
    if (operation === "account show") return JSON.stringify({ user: { name: "first@example.com" } })
    if (operation === "storage blob upload") {
      expect(args).toContain("--overwrite")
      expect(args[args.indexOf("--overwrite") + 1]).toBe("false")
      uploads.push(JSON.parse(await readFile(args[args.indexOf("--file") + 1]!, "utf8")))
      return "{}"
    }
    throw new Error(`Unexpected ${args.join(" ")}`)
  })
  const ui: InstallerUI = { status: vi.fn(), confirm: vi.fn(async () => false), wait: vi.fn() }
  return { path, uploads, leases, context: { azure, run: vi.fn(), env: {}, ui } }
}

it("publishes saved inputs once they match the running Hub, without replacing anything", async () => {
  const s = await scenario()

  await expect(publishLocalInputs(s.context, s.path)).resolves.toMatch(/shared revision 1/)

  expect(s.uploads).toEqual([
    expect.objectContaining({
      revision: 1,
      updatedBy: "first@example.com",
      config,
      terraformInputs: inputs,
    }),
  ])
  // The installation lease is held from the comparison through publication.
  expect(s.leases).toEqual(["acquire", "release"])
})

it("refuses to publish saved inputs that differ from the running Hub, naming only the settings", async () => {
  const s = await scenario()
  live.environment.HUB_TRUSTED_PROXY_HOPS = "2"
  live.image = `registry.azurecr.io/replica-hub@sha256:${"c".repeat(64)}`

  await expect(publishLocalInputs(s.context, s.path)).rejects.toThrow(
    /do not match the running Hub: image, HUB_TRUSTED_PROXY_HOPS\. Values were not printed/,
  )

  expect(s.uploads).toEqual([])
  expect(s.leases).toEqual(["acquire", "release"])
})

it("compares the learning database reference with the running Hub", async () => {
  const learningUrl = `https://vault.vault.azure.net/secrets/learning/${"d".repeat(32)}`
  const s = await scenario({
    ...inputs,
    learning_database_secret: {
      key_vault_id: vaultId,
      secret_id: learningUrl,
    },
  })
  live.environment.AZURE_KEY_VAULT_SECRET_REFERENCES = JSON.stringify({
    DATABASE_URL: runtimeUrl,
    REPLICA_LEARNING_DATABASE_URL: learningUrl,
  })

  await expect(publishLocalInputs(s.context, s.path)).resolves.toMatch(/shared revision 1/)
})
