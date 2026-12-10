import { randomUUID } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { afterEach, expect, it, vi } from "vitest"

import * as azureConfiguration from "../../azure/install/configure/index.ts"
import * as azureInstaller from "../../azure/install/index.ts"
import type { DeploymentResult } from "../../azure/install/types.ts"
import { saveConfig } from "../config/index.ts"
import { openSession } from "../session/index.ts"
import { installationWorkspace } from "../workspace/index.ts"
import type { DeploymentConfig, PublicShareChoice, RunCommand, WizardUI } from "../types.ts"
import { runWizard } from "./index.ts"

const directories: string[] = []
const sessions: Awaited<ReturnType<typeof openSession>>[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(sessions.splice(0).map((session) => session.close()))
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

const target: DeploymentConfig = {
  version: 1,
  cloud: "azure",
  name: "test-hub",
  owner: "test-team",
  azure: {
    subscriptionId: "00000000-0000-0000-0000-000000000001",
    tenantId: "00000000-0000-0000-0000-000000000002",
    location: "eastus2",
    resourceGroup: "test-hub-rg",
  },
}
const sharePrompt = "Public sharing"
const domainPrompt = "Optional custom domain for public links"
const overridePrompt = "Hub uses a generated hostname"

async function fixture({
  publicShare,
  answers = {},
  saved: savedConfig = true,
  hubOrigin = "https://replica.coreai.design",
}: {
  publicShare?: PublicShareChoice
  // Answers for prompts starting with each key, in order; other prompts take their default.
  answers?: Record<string, string[]>
  saved?: boolean
  hubOrigin?: string | null
}) {
  const directory = resolve(`.installer-wizard-share-test-${randomUUID()}`)
  directories.push(directory)
  await mkdir(directory, { mode: 0o700 })
  const path = join(directory, "installation.json")
  const existing: DeploymentConfig = { ...target, ...(publicShare && { publicShare }) }
  if (savedConfig) await saveConfig(path, existing, { exclusive: true })
  if (hubOrigin) {
    const vaultReference = (secret: string) => ({
      key_vault_id: `/subscriptions/${target.azure.subscriptionId}/resourceGroups/test-hub-foundation/providers/Microsoft.KeyVault/vaults/testvault`,
      secret_id: `https://testvault.vault.azure.net/secrets/${secret}/${"a".repeat(32)}`,
    })
    // Hub's settings, saved by post-setup in the installation workspace that installAzure reads.
    const workspace = installationWorkspace(target, directory)
    await mkdir(workspace, { mode: 0o700 })
    await writeFile(
      join(workspace, "installation.tfvars.json"),
      JSON.stringify({
        subscription_id: target.azure.subscriptionId,
        name: target.name,
        owner: target.owner,
        location: target.azure.location,
        resource_group_name: target.azure.resourceGroup,
        hub_application_origin: hubOrigin,
        // Sharing needs complete GitHub sign-in.
        github_app_id: "123",
        github_client_id: "Iv23synthetic",
        github_app_installation_id: "456",
        github_provider_revision: 1,
        runtime_environment_variables: { HUB_TRUSTED_PROXY_HOPS: "1" },
        setup_database_secret: vaultReference("setup-database"),
        runtime_secret_references: {
          HUB_AUTHENTICATION_ENCRYPTION_KEY: vaultReference("hub-authentication-encryption-key"),
          HUB_BOOTSTRAP_SECRET: vaultReference("hub-bootstrap-secret"),
          GITHUB_APP_PRIVATE_KEY_BASE64: vaultReference("github-app-private-key"),
          GITHUB_WEBHOOK_SECRET: vaultReference("github-webhook-secret"),
          GITHUB_CLIENT_SECRET: vaultReference("github-client-secret"),
        },
      }),
      { mode: 0o600 },
    )
  }
  vi.spyOn(azureConfiguration, "configureAzure").mockResolvedValue(structuredClone(target))
  const group = `/subscriptions/${target.azure.subscriptionId}/resourceGroups/${target.azure.resourceGroup}`
  const result: DeploymentResult = {
    name: target.name,
    subscriptionId: target.azure.subscriptionId,
    tenantId: target.azure.tenantId,
    location: target.azure.location,
    url: "https://hub.example.com",
    image: `testhubregistry.azurecr.io/replica-hub@sha256:${"a".repeat(64)}`,
    resources: {
      resourceGroup: group,
      app: `${group}/providers/Microsoft.App/containerApps/test-hub`,
      environment: `${group}/providers/Microsoft.App/managedEnvironments/test-hub`,
      database: `${group}/providers/Microsoft.DBforPostgreSQL/flexibleServers/test-hub`,
      storage: `${group}/providers/Microsoft.Storage/storageAccounts/testhub`,
      registry: `${group}/providers/Microsoft.ContainerRegistry/registries/testhubregistry`,
      vault: `${group}/providers/Microsoft.KeyVault/vaults/testvault`,
      stateStorage: `${group}/providers/Microsoft.Storage/storageAccounts/teststate`,
    },
  }
  const install = vi.spyOn(azureInstaller, "installAzure").mockResolvedValue(result)
  // A wizard that keeps asking would otherwise loop forever on the default answers.
  let prompts = 0
  const answer = (message: string) => {
    if (++prompts > 20) throw new Error("The wizard kept asking the same questions.")
    const key = Object.keys(answers).find(
      (prefix) => message.startsWith(prefix) && answers[prefix]!.length,
    )
    return key ? answers[key]!.shift() : undefined
  }
  const ui = {
    cloud: vi.fn(async () => "azure" as const),
    select: vi.fn(
      async (message: string, options: { value: string }[]) => answer(message) ?? options[0]!.value,
    ),
    text: vi.fn(async (message: string, initial?: string) => answer(message) ?? initial ?? ""),
    confirm: vi.fn(async () => true),
    wait: vi.fn(),
    status: vi.fn(),
    notice: vi.fn(),
  } satisfies WizardUI
  const run = vi.fn<RunCommand>(async (executable, args) => {
    throw new Error(`Unexpected command ${executable} ${args.join(" ")}`)
  })
  const saved = async () => JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>
  const prompted = (prefix: string) =>
    ui.select.mock.calls.filter(([message]) => message.startsWith(prefix))
  return {
    options: { directory, path, run, ui, ...(savedConfig && { existing }) },
    path,
    install,
    ui,
    saved,
    prompted,
  }
}

it("keeps public sharing off on Create without asking or saving a choice", async () => {
  const { options, install, saved, prompted } = await fixture({ saved: false, hubOrigin: null })

  await runWizard({ ...options, entryAction: "create" })

  expect(prompted(sharePrompt)).toEqual([])
  expect(await saved()).not.toHaveProperty("publicShare")
  expect(install.mock.calls[0]![0]).not.toHaveProperty("publicShare")
})

it("leaves an earlier configuration without a public sharing choice when Update keeps the default", async () => {
  const { options, install, saved, prompted } = await fixture({})

  await runWizard({ ...options, entryAction: "update" })

  expect(prompted(sharePrompt)).toHaveLength(1)
  expect(await saved()).not.toHaveProperty("publicShare")
  expect(install.mock.calls[0]![0]).not.toHaveProperty("publicShare")
})

it("saves sharing turned on during Update for a Hub on a custom domain and deploys with it", async () => {
  const { options, install, saved, prompted } = await fixture({
    answers: { [sharePrompt]: ["on"], [domainPrompt]: ["share.example.net"] },
  })
  const choice = { reader: "on", hostname: "share.example.net" }

  await runWizard({ ...options, entryAction: "update" })

  expect(prompted(overridePrompt)).toEqual([])
  expect((await saved()).publicShare).toEqual(choice)
  expect(install.mock.calls[0]![0].publicShare).toEqual(choice)
})

it("saves the non-production override only when the operator selects it for a Hub on its generated hostname", async () => {
  const { options, install, saved } = await fixture({
    hubOrigin: "https://test-hub.example.eastus2.azurecontainerapps.io",
    answers: { [sharePrompt]: ["on"], [overridePrompt]: ["accept"] },
  })
  const choice = { reader: "on", allowSharedSite: true }

  await runWizard({ ...options, entryAction: "update" })

  expect((await saved()).publicShare).toEqual(choice)
  expect(install.mock.calls[0]![0].publicShare).toEqual(choice)
})

it("asks again when the share domain may be the same site as Hub, then deploys only the valid choice", async () => {
  const { options, install, ui, saved, prompted } = await fixture({
    answers: {
      [sharePrompt]: ["on", "on"],
      [domainPrompt]: ["share.coreai.design", "share.example.net"],
    },
  })

  await runWizard({ ...options, entryAction: "update" })

  expect(prompted(sharePrompt)).toHaveLength(2)
  expect(ui.notice).toHaveBeenCalledWith(
    "error",
    expect.stringMatching(/^Public sharing blocked: .*same site/),
  )
  expect(ui.notice.mock.invocationCallOrder[0]).toBeLessThan(install.mock.invocationCallOrder[0]!)
  expect((await saved()).publicShare).toEqual({ reader: "on", hostname: "share.example.net" })
  expect(install).toHaveBeenCalledOnce()
})

it("resumes an interrupted deployment with the saved sharing choice without asking again", async () => {
  const publicShare: PublicShareChoice = { reader: "on", hostname: "share.example.net" }
  const { options, path, install, saved, prompted } = await fixture({ publicShare })
  const draft = await openSession(path)
  await draft.phase("release")
  await draft.close()
  const session = await openSession(path)
  sessions.push(session)

  await runWizard({ ...options, session, entryAction: "resume" })

  expect(prompted(sharePrompt)).toEqual([])
  expect((await saved()).publicShare).toEqual(publicShare)
  expect(install.mock.calls[0]![0].publicShare).toEqual(publicShare)
})

const revokePrompt = (ui: { confirm: { mock: { calls: unknown[][] } } }) =>
  ui.confirm.mock.calls.filter(([message]) =>
    String(message).startsWith("Revoke every existing public link"),
  )

it("turns sharing off after a refused On without warning about links that never existed", async () => {
  const { options, install, ui, saved } = await fixture({
    answers: { [sharePrompt]: ["on", "off"], [domainPrompt]: ["share.coreai.design"] },
  })

  await runWizard({ ...options, entryAction: "update" })

  expect(revokePrompt(ui)).toEqual([])
  expect((await saved()).publicShare).toMatchObject({ reader: "off" })
  expect(install).toHaveBeenCalledOnce()
})

it("keeps the installation's sharing choice when the operator declines to revoke links after a refused change", async () => {
  const publicShare: PublicShareChoice = { reader: "on", hostname: "share.example.net" }
  const { options, install, ui, saved } = await fixture({
    publicShare,
    answers: { [sharePrompt]: ["on", "off"], [domainPrompt]: ["share.example.org"] },
  })
  ui.confirm.mockResolvedValue(false)

  await runWizard({ ...options, entryAction: "update" })

  expect(ui.notice).toHaveBeenCalledWith(
    "error",
    expect.stringMatching(/^Public sharing blocked: the reader uses share\.example\.net/),
  )
  expect(revokePrompt(ui)).toHaveLength(1)
  expect((await saved()).publicShare).toEqual(publicShare)
  expect(install.mock.calls[0]![0].publicShare).toEqual(publicShare)
})
