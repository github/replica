import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, expect, it, vi } from "vitest"

import { CommandExecutionError } from "../../../../installer/command/index.ts"
import { loadConfig, saveConfig } from "../../../../installer/config/index.ts"
import type { DeploymentConfig, InstallerUI } from "../../../../installer/types.ts"
import { installationWorkspace } from "../../../../installer/workspace/index.ts"
import { pullSharedInputs } from "./index.ts"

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
const terraformInputs = {
  subscription_id: config.azure.subscriptionId,
  name: config.name,
  owner: config.owner,
  location: config.azure.location,
  resource_group_name: config.azure.resourceGroup,
  image: `registry.azurecr.io/replica-hub@sha256:${"a".repeat(64)}`,
  deploy_hub: true,
  runtime_database_secret: {
    key_vault_id: "vault",
    secret_id: "https://vault.vault.azure.net/secrets/runtime/" + "a".repeat(32),
  },
  setup_database_secret: {
    key_vault_id: "vault",
    secret_id: "https://vault.vault.azure.net/secrets/setup/" + "b".repeat(32),
  },
  runtime_environment_variables: { HUB_TRUSTED_PROXY_HOPS: "1" },
}
const target = { name: config.name, subscriptionId: config.azure.subscriptionId }

async function scenario() {
  const directory = await mkdtemp(join(process.cwd(), ".replica-pull-"))
  directories.push(directory)
  let etag = '"v3"'
  let stateGroup = true
  let readable = true
  let content: string | undefined = JSON.stringify({
    version: 1,
    revision: 3,
    updatedAt: "2026-11-29T18:02:11.000Z",
    updatedBy: "first@example.com",
    config,
    terraformInputs,
  })
  const azure = vi.fn(async (...args: string[]) => {
    const operation = args.slice(0, 3).join(" ")
    if (operation.startsWith("group exists")) return JSON.stringify(stateGroup)
    if (!readable) throw new CommandExecutionError("The storage account was not found", false, 1)
    if (operation === "storage blob exists")
      return JSON.stringify({ exists: content !== undefined })
    if (operation === "storage blob show") return JSON.stringify(etag)
    if (operation === "storage blob download") {
      await writeFile(args[args.indexOf("--file") + 1]!, content!)
      return "{}"
    }
    throw new CommandExecutionError(`Unexpected ${operation}`)
  })
  const ui: InstallerUI = {
    status: vi.fn(),
    confirm: vi.fn(async () => true),
    wait: vi.fn(async (message: string) => {
      throw new Error(message)
    }),
    select: vi.fn(async () => "shared"),
  }
  const path = join(directory, "installation.json")
  const inputsPath = () =>
    join(installationWorkspace(config, directory), "installation.tfvars.json")
  return {
    directory,
    path,
    inputsPath,
    azure,
    ui,
    unpublish: () => (content = undefined),
    // Another operator publishes a newer revision.
    republish: () => (etag = '"v4"'),
    withoutStateGroup: () => (stateGroup = false),
    unreadable: () => (readable = false),
  }
}

it("writes the shared configuration and inputs on a machine that has neither", async () => {
  const s = await scenario()

  const { config: loaded, shared } = await pullSharedInputs(
    { azure: s.azure, ui: s.ui },
    { path: s.path, target },
  )

  expect(loaded).toEqual(config)
  expect(shared?.record.revision).toBe(3)
  expect(await loadConfig(s.path)).toEqual(config)
  expect(JSON.parse(await readFile(s.inputsPath(), "utf8"))).toEqual(terraformInputs)
})

it("keeps this machine's edits made on top of the current shared revision", async () => {
  const s = await scenario()
  await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path, target })
  const edited = JSON.stringify({ ...terraformInputs, backup_retention_days: 21 })
  await writeFile(s.inputsPath(), edited, { mode: 0o600 })

  await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path })

  expect(s.ui.select).not.toHaveBeenCalled()
  expect(await readFile(s.inputsPath(), "utf8")).toBe(edited)
})

it("ignores values that setup regenerates on every run, such as after a failed run", async () => {
  const s = await scenario()
  await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path, target })
  s.republish()
  await writeFile(
    s.inputsPath(),
    JSON.stringify({
      ...terraformInputs,
      image: `registry.azurecr.io/replica-hub@sha256:${"c".repeat(64)}`,
    }),
    { mode: 0o600 },
  )

  await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path })

  expect(s.ui.select).not.toHaveBeenCalled()
})

it("replaces a copy based on an older revision only with consent, and keeps a private backup of it", async () => {
  const s = await scenario()
  await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path, target })
  const stale = JSON.stringify({
    ...terraformInputs,
    runtime_environment_variables: { HUB_TRUSTED_PROXY_HOPS: "2" },
  })
  await writeFile(s.inputsPath(), stale, { mode: 0o600 })
  s.republish()

  await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path })

  expect(vi.mocked(s.ui.select!).mock.calls[0]![0]).toMatch(
    /based on an older revision.*: Terraform input runtime_environment_variables\./,
  )
  expect(JSON.parse(await readFile(s.inputsPath(), "utf8"))).toEqual(terraformInputs)
  const workspace = installationWorkspace(config, s.directory)
  const backup = (await readdir(workspace)).find((file) =>
    file.startsWith("installation.tfvars.json.local-"),
  )
  expect(await readFile(join(workspace, backup!), "utf8")).toBe(stale)
})

it("never replaces a differing local copy in an unattended run", async () => {
  const s = await scenario()
  await saveConfig(s.path, { ...config, npmRegistry: "https://proxy.example/npm/" })
  const unattended = { ...s.ui, select: undefined }

  await expect(
    pullSharedInputs({ azure: s.azure, ui: unattended }, { path: s.path }),
  ).rejects.toThrow(/configuration npmRegistry.*Unattended setup does not replace local files/s)

  expect((await loadConfig(s.path)).npmRegistry).toBe("https://proxy.example/npm/")
})

it("keeps using an unpublished local installation and says how it will be shared", async () => {
  const s = await scenario()
  await saveConfig(s.path, config)
  s.unpublish()

  const { config: loaded, shared } = await pullSharedInputs(
    { azure: s.azure, ui: s.ui },
    { path: s.path },
  )

  expect(loaded).toEqual(config)
  expect(shared).toBeUndefined()
  expect(vi.mocked(s.ui.status).mock.calls.flat().join("\n")).toMatch(
    /successful Update publishes them/,
  )
})

it("uses this machine's configuration for a first installation without state storage yet", async () => {
  const s = await scenario()
  await saveConfig(s.path, config)
  s.withoutStateGroup()

  expect(await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path })).toEqual({ config })
})

it("uses this machine's configuration when the state account cannot be read yet", async () => {
  const s = await scenario()
  await saveConfig(s.path, config)
  s.unreadable()

  expect(await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path })).toEqual({ config })
  expect(vi.mocked(s.ui.status).mock.calls.flat().join("\n")).toMatch(
    /could not be read yet.*checks again/s,
  )
})

it("fails when loading an installation that is only in Azure cannot read its shared inputs", async () => {
  const s = await scenario()
  s.unreadable()

  await expect(
    pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path, target }),
  ).rejects.toThrow(/storage account was not found/)
})

it("treats public sharing settings derived from the saved choice as regenerated, not as edits", async () => {
  const s = await scenario()
  await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path, target })
  s.republish()
  await writeFile(
    s.inputsPath(),
    JSON.stringify({
      ...terraformInputs,
      runtime_environment_variables: {
        ...terraformInputs.runtime_environment_variables,
        HUB_PUBLIC_SHARE_ENABLED: "false",
      },
    }),
    { mode: 0o600 },
  )

  await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path })

  expect(s.ui.select).not.toHaveBeenCalled()
})

it("lists a differing public sharing choice by name", async () => {
  const s = await scenario()
  await saveConfig(s.path, { ...config, publicShare: { reader: "on" } })
  const unattended = { ...s.ui, select: undefined }

  await expect(
    pullSharedInputs({ azure: s.azure, ui: unattended }, { path: s.path }),
  ).rejects.toThrow(/configuration publicShare/)
})

it("refreshes regenerated values such as the image from a newer shared version", async () => {
  const s = await scenario()
  await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path, target })
  const older = {
    ...terraformInputs,
    image: `registry.azurecr.io/replica-hub@sha256:${"c".repeat(64)}`,
  }
  await writeFile(s.inputsPath(), JSON.stringify(older), { mode: 0o600 })
  s.republish()

  await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path })

  expect(JSON.parse(await readFile(s.inputsPath(), "utf8"))).toEqual(terraformInputs)
})

it("keeps the saved inputs that an unfinished post-setup action depends on", async () => {
  const s = await scenario()
  await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path, target })
  const pending = JSON.stringify({
    ...terraformInputs,
    image: `registry.azurecr.io/replica-hub@sha256:${"c".repeat(64)}`,
  })
  await writeFile(s.inputsPath(), pending, { mode: 0o600 })
  await writeFile(
    join(installationWorkspace(config, s.directory), "post-desired.json"),
    JSON.stringify({ phase: "pending" }),
    {
      mode: 0o600,
    },
  )
  s.republish()

  await pullSharedInputs({ azure: s.azure, ui: s.ui }, { path: s.path })

  expect(await readFile(s.inputsPath(), "utf8")).toBe(pending)
})
