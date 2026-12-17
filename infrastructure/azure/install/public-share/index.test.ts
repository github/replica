import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { resolve } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { DeploymentConfig, PublicShareChoice } from "../../../installer/types.ts"
import type { DnsResolver } from "../private-preview/dns/index.ts"
import { listingDeniedCondition } from "../private-preview/plan/index.ts"
import { preparePublicShare } from "./index.ts"

const fake = vi.hoisted(() => ({
  terraform: undefined as undefined | ((options: { beforeApply?(): Promise<void> }) => unknown),
  lease: undefined as undefined | (() => unknown),
}))
vi.mock("../../../terraform/index.ts", () => ({
  terraformModule: (options: { beforeApply?(): Promise<void> }) => fake.terraform!(options),
}))
vi.mock("../lease/index.ts", () => ({ acquireLease: async () => fake.lease!() }))

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

interface Variables {
  reader: "absent" | "disabled" | "enabled"
  custom_hostname: string | null
  bind_custom_hostname: boolean
  writer_principal_id: string | null
  image: string
}

// What the public-share Terraform state records before this run.
interface Current {
  reader: "absent" | "disabled" | "enabled"
  writer?: boolean
  // Reader grants without the reader app, as after an apply that failed before creating it.
  readerGrants?: boolean
  boundHostname?: string
}

const subscriptionId = "00000000-0000-0000-0000-000000000001"
const hubPrincipal = "22222222-2222-4222-8222-222222222222"
const readerPrincipal = "33333333-3333-4333-8333-333333333333"
const lineage = "11111111-1111-4111-8111-111111111111"
const image = `registry.azurecr.io/replica-hub@sha256:${"a".repeat(64)}`
const generated = "sample-hub-share.example.eastus2.azurecontainerapps.io"
const shareHostname = "share.example.net"
const exportAccountId = `/subscriptions/${subscriptionId}/resourceGroups/sample-hub-share/providers/Microsoft.Storage/storageAccounts/samplehubpub`
const containerId = `${exportAccountId}/blobServices/default/containers/public-share-exports`
const registryId = `/subscriptions/${subscriptionId}/resourceGroups/sample-hub-foundation/providers/Microsoft.ContainerRegistry/registries/sample`
const vaultId = `/subscriptions/${subscriptionId}/resourceGroups/sample-hub-foundation/providers/Microsoft.KeyVault/vaults/samplevault`
const githubSecret = (name: string) => ({
  key_vault_id: vaultId,
  secret_id: `https://samplevault.vault.azure.net/secrets/${name}/1`,
})
// Sharing needs complete GitHub sign-in; local administrator sign-in alone is not enough.
const githubSignIn = {
  github_app_id: "123",
  github_client_id: "Iv23synthetic",
  github_app_installation_id: "456",
  github_provider_revision: 1,
  runtime_secret_references: {
    GITHUB_APP_PRIVATE_KEY_BASE64: githubSecret("github-app-private-key"),
    GITHUB_WEBHOOK_SECRET: githubSecret("github-webhook-secret"),
    GITHUB_CLIENT_SECRET: githubSecret("github-client-secret"),
  },
}
const customHub = {
  hub_application_origin: "https://replica.coreai.design",
  ...githubSignIn,
  runtime_environment_variables: { HUB_TRUSTED_PROXY_HOPS: "1", HUB_LOCAL_SIGN_IN: "true" },
}
const generatedHub = {
  ...customHub,
  hub_application_origin: "https://sample-hub.example.eastus2.azurecontainerapps.io",
}
const shareSettings = (origin = `https://${generated}`) => ({
  HUB_PUBLIC_SHARE_ENABLED: "true",
  HUB_PUBLIC_SHARE_ORIGIN: origin,
  HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "samplehubpub",
  HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
})
// Hub inputs saved by an earlier run that turned sharing on.
const sharingHub = {
  ...customHub,
  runtime_environment_variables: { ...customHub.runtime_environment_variables, ...shareSettings() },
}
// After sharing was on, Hub keeps export storage access to revoke links and delete copies.
const drainingHub = {
  ...customHub,
  runtime_environment_variables: {
    ...customHub.runtime_environment_variables,
    HUB_PUBLIC_SHARE_ENABLED: "false",
    HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "samplehubpub",
    HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
  },
}
const on = (choice: Partial<PublicShareChoice> = {}): PublicShareChoice => ({
  reader: "on",
  ...choice,
})
const dnsReady: DnsResolver = {
  cname: async () => [generated],
  txt: async () => [["VERIFY123"]],
}

function stateSnapshot(current: Current | undefined, emptyState: boolean) {
  if (!current) return { format_version: "1.0" }
  if (emptyState) return { format_version: "1.0", values: { root_module: {} } }
  // Export storage, environment, identity and group survive every mode.
  const resources: unknown[] = [
    "azurerm_resource_group.share",
    "azurerm_storage_account.exports",
    "azurerm_storage_container.exports",
    "azurerm_container_app_environment.share",
    "azurerm_user_assigned_identity.reader",
  ].map((address) => ({ address, values: {} }))
  if (current.reader !== "absent")
    resources.push({
      address: "azurerm_container_app.reader[0]",
      values: {
        name: "sample-hub-share",
        ingress: current.reader === "enabled" ? [{ external_enabled: true }] : [],
      },
    })
  if (current.boundHostname)
    resources.push({
      address: "azurerm_container_app_custom_domain.reader[0]",
      values: { name: current.boundHostname },
    })
  if (current.reader !== "absent" || current.readerGrants)
    resources.push(
      { address: "azurerm_role_assignment.image_pull[0]", values: {} },
      { address: "azurerm_role_assignment.reader_exports[0]", values: {} },
    )
  if (current.writer)
    resources.push({
      address: "azurerm_role_assignment.writer[0]",
      values: { principal_id: hubPrincipal },
    })
  return { format_version: "1.0", values: { root_module: { resources } } }
}

const grant = (
  principalId: string,
  roleDefinitionName: string,
  scope: string,
  condition: string | null = null,
) => ({
  id: `${scope}/providers/Microsoft.Authorization/roleAssignments/${roleDefinitionName.replaceAll(" ", "-")}`,
  scope,
  principalId,
  roleDefinitionName,
  condition,
  conditionVersion: condition ? "2.0" : null,
})

async function fixture({
  choice,
  current,
  orphaned = false,
  emptyState = false,
  snapshot,
  unexpectedReaderGrant = false,
  unmanagedHubGrant = false,
  readyAfterChecks = 1,
  bindFailure,
  conditionDroppedOnApply = false,
  readerGrantsSurviveApply = false,
  planBlocked = false,
  serving,
  servingAfterRelease,
}: {
  choice?: PublicShareChoice
  current?: Current
  // The share group exists without saved state.
  orphaned?: boolean
  // Saved state exists but records no resources, as after an On that failed once state was seeded.
  emptyState?: boolean
  // What `terraform show -json` returns instead of the snapshot for current.
  snapshot?: unknown
  unexpectedReaderGrant?: boolean
  // Hub can reach the export container through a grant the wizard does not manage.
  unmanagedHubGrant?: boolean
  // How many readiness checks see the latest revision not ready yet, plus one; Infinity never.
  readyAfterChecks?: number
  bindFailure?: "never bound"
  conditionDroppedOnApply?: boolean
  readerGrantsSurviveApply?: boolean
  planBlocked?: boolean
  // The serving Hub's HUB_PUBLIC_SHARE_* settings; by default, those in the saved inputs.
  serving?: Record<string, string>
  // After the release; by default, the settings this run returned for the release.
  servingAfterRelease?: Record<string, string>
}) {
  const directory = resolve(`.share-prepare-test-${randomUUID()}`)
  directories.push(directory)
  await mkdir(directory, { mode: 0o700 })
  const config: DeploymentConfig = {
    version: 1,
    cloud: "azure",
    name: "sample-hub",
    owner: "sample-team",
    ...(choice && { publicShare: choice }),
    azure: {
      subscriptionId,
      tenantId: subscriptionId,
      location: "eastus2",
      resourceGroup: "sample-hub-rg",
    },
  }
  let blob = current
    ? JSON.stringify({
        version: 4,
        terraform_version: "1.13.0",
        serial: 3,
        lineage,
        outputs: {},
        resources: [],
      })
    : undefined
  // What Azure has now; each apply replaces it with what the applied variables declare.
  const live = {
    reader: current?.reader ?? "absent",
    writer: Boolean(current?.writer),
    readerGrants: (current?.reader ?? "absent") !== "absent" || Boolean(current?.readerGrants),
    unconditioned: false,
    hostname: current?.boundHostname ?? null,
    bindings: new Map<string, string>(
      current?.boundHostname ? [[current.boundHostname, "SniEnabled"]] : [],
    ),
  }
  const applied: Variables[] = []
  const inits = vi.fn()
  fake.terraform = ({ beforeApply }) => ({
    init: inits,
    rawState: async () => JSON.parse(blob!),
    stateSnapshot: async () => snapshot ?? stateSnapshot(current, emptyState),
    async output() {
      // A disabled reader runs without ingress but already has its generated hostname.
      const present = live.reader !== "absent"
      return {
        generated_origin: present ? `https://${generated}` : null,
        custom_origin:
          live.reader === "enabled" && live.hostname ? `https://${live.hostname}` : null,
        generated_hostname: present ? generated : null,
        custom_domain_verification_id: present ? "VERIFY123" : null,
        storage_account: "samplehubpub",
        storage_container: "public-share-exports",
      }
    },
    async apply(file: string) {
      if (planBlocked) throw new Error("Public sharing plan blocked: synthetic.")
      await beforeApply?.()
      const variables = JSON.parse(await readFile(file, "utf8")) as Variables
      applied.push(variables)
      live.reader = variables.reader
      live.writer = variables.writer_principal_id !== null
      live.readerGrants = variables.reader !== "absent" || readerGrantsSurviveApply
      live.unconditioned = conditionDroppedOnApply
      live.hostname =
        variables.reader === "enabled" && variables.bind_custom_hostname
          ? variables.custom_hostname
          : null
      for (const name of live.bindings.keys())
        if (name !== live.hostname) live.bindings.delete(name)
      if (live.hostname && !live.bindings.has(live.hostname))
        live.bindings.set(live.hostname, "Disabled")
      const state = JSON.parse(blob!) as { serial: number }
      blob = JSON.stringify({ ...state, serial: state.serial + 1 })
    },
  })
  const leases: {
    verify: ReturnType<typeof vi.fn>
    release: ReturnType<typeof vi.fn>
    reportRetained: ReturnType<typeof vi.fn>
  }[] = []
  fake.lease = () => {
    const lease = { held: true, verify: vi.fn(), release: vi.fn(), reportRetained: vi.fn() }
    leases.push(lease)
    return lease
  }
  let readinessChecks = 0
  let servingEnv: Record<string, string> = {}
  const shareEnv = (inputs: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries((inputs.runtime_environment_variables ?? {}) as Record<string, string>).filter(
        ([name]) => name.startsWith("HUB_PUBLIC_SHARE_"),
      ),
    )
  const groupExists = () => orphaned || (current !== undefined && !emptyState) || applied.length > 0
  const azure = vi.fn(async (...args: string[]) => {
    const operation = args.slice(0, 3).join(" ")
    const value = (flag: string) => args[args.indexOf(flag) + 1]!
    if (operation === "storage blob exists") return JSON.stringify({ exists: blob !== undefined })
    if (operation === "storage blob download") {
      await writeFile(value("--file"), blob!)
      return ""
    }
    if (operation === "storage blob upload") {
      blob = await readFile(value("--file"), "utf8")
      return ""
    }
    if (operation === "group exists --name") return JSON.stringify(groupExists())
    if (operation === "identity list --resource-group")
      return JSON.stringify(groupExists() ? [readerPrincipal] : [])
    if (operation === "identity show --ids")
      return JSON.stringify(
        value("--ids").endsWith("/sample-hub-hub") ? hubPrincipal : readerPrincipal,
      )
    if (operation === "containerapp list --resource-group")
      return JSON.stringify([
        { env: Object.entries(servingEnv).map(([name, value]) => ({ name, value })) },
      ])
    if (operation === "role assignment list") {
      if (value("--assignee-object-id") === hubPrincipal)
        return JSON.stringify([
          ...(live.writer
            ? [grant(hubPrincipal, "Storage Blob Data Contributor", containerId)]
            : []),
          ...(unmanagedHubGrant
            ? [grant(hubPrincipal, "Storage Blob Data Owner", exportAccountId)]
            : []),
        ])
      return JSON.stringify([
        ...(live.readerGrants
          ? [
              grant(readerPrincipal, "AcrPull", registryId),
              grant(
                readerPrincipal,
                "Storage Blob Data Reader",
                containerId,
                live.unconditioned ? null : listingDeniedCondition,
              ),
            ]
          : []),
        ...(unexpectedReaderGrant
          ? [grant(readerPrincipal, "Key Vault Secrets User", vaultId)]
          : []),
      ])
    }
    if (operation === "containerapp show --name") {
      readinessChecks++
      return JSON.stringify({
        latest: "share--2",
        ready: readinessChecks >= readyAfterChecks ? "share--2" : "share--1",
      })
    }
    if (operation === "containerapp hostname list")
      return JSON.stringify(
        [...live.bindings].map(([name, bindingType]) => ({ name, bindingType })),
      )
    if (operation === "containerapp hostname bind") {
      if (bindFailure !== "never bound") live.bindings.set(value("--hostname"), "SniEnabled")
      return ""
    }
    throw new Error(`Unexpected Azure command: ${args.join(" ")}`)
  })
  const status = vi.fn()
  const notice = vi.fn()
  const prepare = async (inputs: Record<string, unknown>, resolver?: DnsResolver) => {
    servingEnv = serving ?? shareEnv(inputs)
    const prepared = await preparePublicShare(
      {
        config,
        directory,
        run: vi.fn(),
        azure,
        env: {},
        ui: { status, notice, confirm: vi.fn(), wait: vi.fn() },
      },
      {
        image,
        foundation: {
          vault_id: vaultId,
          vault_url: "https://samplevault.vault.azure.net/",
          registry_id: registryId,
          registry_url: "registry.azurecr.io",
        },
        inputs,
        lock: { verify: vi.fn() },
        releaseAccount: "samplehubhub",
        resolver: resolver ?? { cname: async () => [], txt: async () => [] },
        // Keep every case off the real ten-second polling delay.
        readiness: { attempts: 3, delayMs: 0 },
      },
    )
    // The Hub release deploys the returned inputs before finish() runs.
    servingEnv = servingAfterRelease ?? shareEnv(prepared.inputs)
    return prepared
  }
  const uploads = () =>
    azure.mock.calls.filter((call) => call.slice(0, 3).join(" ") === "storage blob upload")
  const binds = () =>
    azure.mock.calls.filter((call) => call.slice(0, 3).join(" ") === "containerapp hostname bind")
  return { prepare, applied, inits, leases, uploads, binds, readiness: () => readinessChecks }
}

describe("preparePublicShare", () => {
  it.each([
    ["an earlier configuration without a public sharing choice", undefined],
    ["sharing that was only ever off", { reader: "off", hostname: shareHostname } as const],
  ])("leaves %s without Terraform, state, or Hub share settings", async (_, choice) => {
    const { prepare, inits, uploads } = await fixture({ ...(choice && { choice }) })
    // Manually saved values are replaced: Hub gets no share settings while sharing is off.
    const inputs = {
      ...customHub,
      runtime_environment_variables: {
        ...customHub.runtime_environment_variables,
        HUB_PUBLIC_SHARE_ENABLED: "true",
      },
    }

    const prepared = await prepare(inputs)

    expect(prepared.inputs).toEqual(customHub)
    await expect(prepared.finish()).resolves.toEqual([])
    expect(inits).not.toHaveBeenCalled()
    expect(uploads()).toEqual([])
  })

  it("creates nothing for Off when saved state exists but records no resources", async () => {
    const { prepare, applied, leases } = await fixture({
      choice: { reader: "off" },
      current: { reader: "absent" },
      emptyState: true,
    })

    const prepared = await prepare(sharingHub)
    await prepared.finish()

    expect(applied).toEqual([])
    expect(leases).toEqual([])
    expect(prepared.inputs).toEqual(customHub)
  })

  it("blocks Off before any apply when saved state records no resources but the share group exists", async () => {
    const { prepare, applied, leases } = await fixture({
      choice: { reader: "off" },
      current: { reader: "absent" },
      emptyState: true,
      orphaned: true,
    })

    await expect(prepare(drainingHub)).rejects.toThrow(
      /records no resources, but public sharing resources exist/,
    )
    expect(applied).toEqual([])
    expect(leases).toEqual([])
  })

  it("blocks Off when saved state has an unexpected shape instead of treating it as empty", async () => {
    const { prepare, applied } = await fixture({
      choice: { reader: "off" },
      current: { reader: "absent" },
      snapshot: { format_version: "1.0", values: { root_module: { resources: {} } } },
    })

    await expect(prepare(drainingHub)).rejects.toThrow(/saved state has an unexpected shape/)
    expect(applied).toEqual([])
  })

  it.each([
    ["sharing stays off", undefined],
    ["sharing is turned on", on()],
  ])(
    "blocks before Terraform when saved state is missing but the share group exists and %s",
    async (_, choice) => {
      const { prepare, inits, uploads, applied } = await fixture({
        orphaned: true,
        ...(choice && { choice }),
      })

      await expect(prepare(customHub)).rejects.toThrow(
        /missing, but public sharing resources exist/,
      )
      expect(inits).not.toHaveBeenCalled()
      expect(uploads()).toEqual([])
      expect(applied).toEqual([])
    },
  )

  it("turns on the reader without ingress, releases Hub sharing on the generated origin, then opens ingress", async () => {
    const { prepare, applied, leases } = await fixture({ choice: on() })

    const prepared = await prepare(customHub)

    expect(applied).toEqual([
      expect.objectContaining({
        reader: "disabled",
        custom_hostname: null,
        bind_custom_hostname: false,
        writer_principal_id: hubPrincipal,
        image,
      }),
    ])
    expect(prepared.inputs).toEqual(sharingHub)

    await prepared.finish()

    expect(applied[1]).toMatchObject({
      reader: "enabled",
      writer_principal_id: hubPrincipal,
      image,
    })
    expect(leases).toHaveLength(2)
    for (const lease of leases) expect(lease.release).toHaveBeenCalledOnce()
  })

  it("refuses to turn on sharing while Hub uses its generated hostname, before any change", async () => {
    const { prepare, inits, uploads } = await fixture({ choice: on() })

    await expect(prepare(generatedHub)).rejects.toThrow(/generated hostname/)
    expect(inits).not.toHaveBeenCalled()
    expect(uploads()).toEqual([])
  })

  it.each([
    [
      "only local administrator sign-in",
      {
        hub_application_origin: customHub.hub_application_origin,
        runtime_environment_variables: customHub.runtime_environment_variables,
      },
    ],
    [
      "the GitHub webhook secret missing",
      {
        ...customHub,
        runtime_secret_references: {
          GITHUB_APP_PRIVATE_KEY_BASE64: githubSecret("github-app-private-key"),
          GITHUB_CLIENT_SECRET: githubSecret("github-client-secret"),
        },
      },
    ],
  ])("refuses to turn on sharing with %s, before any change", async (_, inputs) => {
    const { prepare, inits, uploads } = await fixture({ choice: on() })

    await expect(prepare(inputs)).rejects.toThrow(/complete GitHub sign-in/)
    expect(inits).not.toHaveBeenCalled()
    expect(uploads()).toEqual([])
  })

  it("turns on sharing for a Hub on its generated hostname with the non-production override", async () => {
    const { prepare, applied } = await fixture({ choice: on({ allowSharedSite: true }) })

    const prepared = await prepare(generatedHub)

    expect(applied).toHaveLength(1)
    expect(prepared.inputs.runtime_environment_variables).toEqual({
      ...generatedHub.runtime_environment_variables,
      ...shareSettings(),
      HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE: "true",
    })
  })

  it("refuses a saved shared-site override while Hub uses a custom domain, before any change", async () => {
    const { prepare, inits, uploads } = await fixture({ choice: on({ allowSharedSite: true }) })

    await expect(prepare(customHub)).rejects.toThrow(/shared-site override/)
    expect(inits).not.toHaveBeenCalled()
    expect(uploads()).toEqual([])
  })

  it("re-runs unchanged sharing with one apply, the same Hub settings, and nothing to remove afterwards", async () => {
    const { prepare, applied } = await fixture({
      choice: on(),
      current: { reader: "enabled", writer: true },
    })

    const prepared = await prepare(sharingHub)
    await prepared.finish()

    expect(applied).toEqual([
      expect.objectContaining({ reader: "enabled", writer_principal_id: hubPrincipal }),
    ])
    expect(prepared.inputs).toEqual(sharingHub)
  })

  it("keeps ingress open for a sharing Hub when turning sharing off, then closes it and keeps Hub's grant", async () => {
    const { prepare, applied } = await fixture({
      choice: { reader: "off" },
      current: { reader: "enabled", writer: true },
    })

    const prepared = await prepare(sharingHub)

    expect(applied).toEqual([
      expect.objectContaining({ reader: "enabled", writer_principal_id: hubPrincipal }),
    ])
    expect(prepared.inputs).toEqual(drainingHub)

    await prepared.finish()

    expect(applied).toHaveLength(2)
    expect(applied[1]).toMatchObject({
      reader: "disabled",
      writer_principal_id: hubPrincipal,
      custom_hostname: null,
    })
  })

  it("closes ingress before the release when turning sharing off for a Hub that does not share", async () => {
    const { prepare, applied } = await fixture({
      choice: { reader: "off" },
      current: { reader: "enabled", writer: true },
    })

    const prepared = await prepare(drainingHub)
    await prepared.finish()

    expect(applied).toEqual([
      expect.objectContaining({ reader: "disabled", writer_principal_id: hubPrincipal }),
    ])
    expect(prepared.inputs).toEqual(drainingHub)
  })

  it("removes the reader and its custom domain only after the release and keeps Hub's grant", async () => {
    const { prepare, applied } = await fixture({
      choice: { reader: "removed" },
      current: { reader: "enabled", writer: true, boundHostname: shareHostname },
    })
    const inputs = {
      ...customHub,
      runtime_environment_variables: {
        ...customHub.runtime_environment_variables,
        ...shareSettings(`https://${shareHostname}`),
      },
    }

    const prepared = await prepare(inputs)

    expect(applied).toEqual([
      expect.objectContaining({
        reader: "enabled",
        custom_hostname: shareHostname,
        bind_custom_hostname: true,
        writer_principal_id: hubPrincipal,
      }),
    ])
    expect(prepared.inputs).toEqual(drainingHub)

    await prepared.finish()

    expect(applied[1]).toMatchObject({
      reader: "absent",
      custom_hostname: null,
      bind_custom_hostname: false,
      writer_principal_id: hubPrincipal,
    })
  })

  it("keeps Hub sharing off and the reader without ingress when the revision of a first opt-in is not ready", async () => {
    const { prepare, applied, readiness } = await fixture({
      choice: on(),
      readyAfterChecks: Infinity,
    })

    const prepared = await prepare(customHub)
    const notes = (await prepared.finish()).join("\n")

    expect(readiness()).toBe(3)
    expect(prepared.inputs).toEqual(drainingHub)
    expect(applied).toEqual([
      expect.objectContaining({ reader: "disabled", writer_principal_id: hubPrincipal }),
    ])
    expect(notes).toMatch(/not ready/)
  })

  it("waits for the reader revision before turning on Hub sharing", async () => {
    const { prepare, readiness } = await fixture({ choice: on(), readyAfterChecks: 2 })

    const prepared = await prepare(customHub)

    expect(readiness()).toBe(2)
    expect(prepared.inputs).toEqual(sharingHub)
  })

  it("keeps a sharing Hub sharing while a new reader revision is not ready", async () => {
    const { prepare } = await fixture({
      choice: on(),
      current: { reader: "enabled", writer: true },
      readyAfterChecks: Infinity,
    })

    const prepared = await prepare(sharingHub)

    expect(prepared.inputs).toEqual(sharingHub)
  })

  it("keeps links on the generated origin and lists the DNS records until the custom domain can be bound", async () => {
    const { prepare, applied, binds } = await fixture({ choice: on({ hostname: shareHostname }) })

    const prepared = await prepare(customHub)
    const notes = (await prepared.finish()).join("\n")

    expect(applied).toEqual([
      expect.objectContaining({ reader: "disabled", custom_hostname: null }),
      expect.objectContaining({
        reader: "enabled",
        custom_hostname: shareHostname,
        bind_custom_hostname: false,
      }),
    ])
    expect(binds()).toEqual([])
    expect(prepared.inputs).toEqual(sharingHub)
    expect(notes).toMatch(new RegExp(`CNAME\\s+${shareHostname}\\b.*${generated}`))
    expect(notes).toMatch(new RegExp(`TXT\\s+asuid\\.${shareHostname}\\b.*VERIFY123`))
  })

  it("binds the custom domain once DNS is ready and gives Hub the custom origin", async () => {
    const { prepare, applied, binds } = await fixture({
      choice: on({ hostname: shareHostname }),
      current: { reader: "enabled", writer: true },
    })

    const prepared = await prepare(sharingHub, dnsReady)
    await prepared.finish()

    expect(applied).toEqual([
      expect.objectContaining({ custom_hostname: shareHostname, bind_custom_hostname: true }),
    ])
    expect(binds()).toHaveLength(1)
    expect(prepared.inputs.runtime_environment_variables).toEqual({
      ...customHub.runtime_environment_variables,
      ...shareSettings(`https://${shareHostname}`),
    })
  })

  it("keeps Hub on the generated origin when the custom domain's certificate is not bound", async () => {
    const { prepare } = await fixture({
      choice: on({ hostname: shareHostname }),
      current: { reader: "enabled", writer: true },
      bindFailure: "never bound",
    })

    const prepared = await prepare(sharingHub, dnsReady)
    const notes = (await prepared.finish()).join("\n")

    expect(prepared.inputs).toEqual(sharingHub)
    expect(notes).toContain(`https://${shareHostname}`)
  })

  it("keeps new links on the generated origin when the custom domain binds but the new reader revision is not ready", async () => {
    const { prepare, binds } = await fixture({
      choice: on({ hostname: shareHostname }),
      current: { reader: "enabled", writer: true },
      readyAfterChecks: Infinity,
    })

    const prepared = await prepare(sharingHub, dnsReady)

    expect(binds()).toHaveLength(1)
    expect(prepared.inputs).toEqual(sharingHub)
  })

  it("keeps a sharing Hub on the custom origin it already uses while a new reader revision is not ready", async () => {
    const customLinks = {
      ...customHub,
      runtime_environment_variables: {
        ...customHub.runtime_environment_variables,
        ...shareSettings(`https://${shareHostname}`),
      },
    }
    const { prepare } = await fixture({
      choice: on({ hostname: shareHostname }),
      current: { reader: "enabled", writer: true, boundHostname: shareHostname },
      readyAfterChecks: Infinity,
    })

    const prepared = await prepare(customLinks)

    expect(prepared.inputs).toEqual(customLinks)
  })

  it("blocks before any apply when the reader identity has a grant the wizard does not manage", async () => {
    const { prepare, applied, leases } = await fixture({
      choice: on(),
      current: { reader: "disabled" },
      unexpectedReaderGrant: true,
    })

    await expect(prepare(customHub)).rejects.toThrow(/unexpected grant/)
    expect(applied).toEqual([])
    expect(leases).toEqual([])
  })

  it("blocks before any apply when Hub reaches the export container through a grant the wizard does not manage", async () => {
    const { prepare, applied, leases } = await fixture({
      choice: on(),
      current: { reader: "enabled", writer: true },
      unmanagedHubGrant: true,
    })

    await expect(prepare(sharingHub)).rejects.toThrow(/does not manage/)
    expect(applied).toEqual([])
    expect(leases).toEqual([])
  })

  it("stops before the Hub release and keeps the release lock when the reader may list exports after apply", async () => {
    const { prepare, applied, leases } = await fixture({
      choice: on(),
      conditionDroppedOnApply: true,
    })

    await expect(prepare(customHub)).rejects.toThrow(/does not deny blob listing/)

    expect(applied).toHaveLength(1)
    expect(leases[0]!.release).not.toHaveBeenCalled()
    expect(leases[0]!.reportRetained).toHaveBeenCalled()
  })

  it("removes reader grants left by an apply that failed before creating the reader app", async () => {
    const { prepare, applied, leases } = await fixture({
      choice: { reader: "off" },
      current: { reader: "absent", writer: true, readerGrants: true },
    })

    const prepared = await prepare(drainingHub)

    expect(applied).toEqual([
      expect.objectContaining({ reader: "absent", writer_principal_id: hubPrincipal }),
    ])
    expect(leases[0]!.release).toHaveBeenCalledOnce()
    expect(prepared.inputs).toEqual(drainingHub)
  })

  it("keeps the release lock when a reader grant remains after an apply that removes the reader", async () => {
    const { prepare, applied, leases } = await fixture({
      choice: { reader: "off" },
      current: { reader: "absent", writer: true, readerGrants: true },
      readerGrantsSurviveApply: true,
    })

    await expect(prepare(drainingHub)).rejects.toThrow(/unexpected grant/)

    expect(applied).toHaveLength(1)
    expect(leases[0]!.release).not.toHaveBeenCalled()
  })

  it("releases the release lock when the plan is blocked before anything is applied", async () => {
    const { prepare, applied, leases } = await fixture({
      choice: on(),
      current: { reader: "disabled" },
      planBlocked: true,
    })

    await expect(prepare(customHub)).rejects.toThrow(/plan blocked/)

    expect(applied).toEqual([])
    expect(leases[0]!.release).toHaveBeenCalledOnce()
  })

  it("changes nothing after the release when the serving Hub's share settings differ from the released ones", async () => {
    const { prepare, applied } = await fixture({
      choice: { reader: "off" },
      current: { reader: "enabled", writer: true },
      servingAfterRelease: shareSettings(),
    })

    const prepared = await prepare(sharingHub)
    await expect(prepared.finish()).rejects.toThrow(/settings changed after this release/)

    expect(applied).toHaveLength(1)
    expect(applied[0]).toMatchObject({ reader: "enabled", writer_principal_id: hubPrincipal })
  })
})
