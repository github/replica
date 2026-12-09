import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, describe, it } from "node:test"

import type { Run } from "../private-preview/index.ts"
import { keepPublicShare } from "./index.ts"

const subscriptionId = "00000000-0000-0000-0000-000000000001"
const lineage = "11111111-1111-4111-8111-111111111111"
const oldImage = `example.azurecr.io/hub@sha256:${"a".repeat(64)}`
const newImage = `example.azurecr.io/hub@sha256:${"c".repeat(64)}`
const customHubOrigin = "https://replica.coreai.design"
const generatedHubOrigin = "https://sample-hub.example.eastus2.azurecontainerapps.io"
const generatedOrigin = "https://sample-hub-share.example.eastus2.azurecontainerapps.io"
const customOrigin = "https://share.example.net"
const writerPrincipal = "22222222-2222-4222-8222-222222222222"

let directory: string
beforeEach(() => {
  directory = resolve(import.meta.dirname, `.keep-share-test-${randomUUID()}`)
  mkdirSync(directory, { mode: 0o700 })
})
afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

// What the running Hub app has from the last setup Update that turned sharing on.
const sharingHub = {
  HUB_PUBLIC_SHARE_ENABLED: "true",
  HUB_PUBLIC_SHARE_ORIGIN: customOrigin,
  HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "samplehubpub",
  HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
}
// After sharing was on, Hub keeps export storage access to revoke links and delete copies.
const drainingHub = {
  HUB_PUBLIC_SHARE_ENABLED: "false",
  HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "samplehubpub",
  HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
}

function readerEnvironment(overrides: Record<string, string> = {}) {
  return Object.entries({
    PUBLIC_SHARE_GENERATED_ORIGIN: generatedOrigin,
    PUBLIC_SHARE_CUSTOM_ORIGIN: customOrigin,
    PUBLIC_SHARE_STORAGE_ACCOUNT: "samplehubpub",
    PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
    ...overrides,
  }).map(([name, value]) => ({ name, value }))
}

function readerApp(image: string, { ingress = true, env = readerEnvironment() } = {}) {
  return {
    template: [{ container: [{ name: "reader", image, env }] }],
    ingress: ingress ? [{ external_enabled: true, target_port: 3003 }] : [],
    registry: [{ server: "example.azurecr.io" }],
    identity: [{ type: "UserAssigned" }],
    workload_profile_name: "Consumption",
  }
}

const update = (address: string, before: unknown, after: unknown) => ({
  address,
  change: { actions: ["update"], before, after },
})

function scenario({
  hub = sharingHub as Record<string, string>,
  hubOrigin = customHubOrigin,
  stateExists = true,
  reader = readerApp(oldImage) as ReturnType<typeof readerApp> | null,
  domain = true,
  writer = true,
  openedLineage = lineage,
  plan,
  applyFails = false,
  supplied = {} as Record<string, string>,
  suppliedReferences = {} as Record<string, unknown>,
}: {
  hub?: Record<string, string>
  // The origin the release gives Hub; null leaves it out of the release inputs.
  hubOrigin?: string | null
  stateExists?: boolean
  reader?: ReturnType<typeof readerApp> | null
  domain?: boolean
  writer?: boolean
  openedLineage?: string
  plan?: { resource_changes: unknown[] }
  applyFails?: boolean
  supplied?: Record<string, string>
  suppliedReferences?: Record<string, unknown>
} = {}) {
  const variablesPath = join(directory, "hub.tfvars.json")
  writeFileSync(
    variablesPath,
    JSON.stringify({
      subscription_id: subscriptionId,
      name: "sample-hub",
      owner: "sample-team",
      location: "eastus2",
      resource_group_name: "sample-hub-rg",
      acr_id: `/subscriptions/${subscriptionId}/resourceGroups/sample-hub-foundation/providers/Microsoft.ContainerRegistry/registries/example`,
      image: newImage,
      ...(hubOrigin && { hub_application_origin: hubOrigin }),
      runtime_environment_variables: {
        HUB_TRUSTED_PROXY_HOPS: "1",
        PUBLIC_SETTING: "kept",
        ...supplied,
      },
      runtime_secret_references: suppliedReferences,
    }),
    { mode: 0o600 },
  )
  const savedState = JSON.stringify({
    version: 4,
    terraform_version: "1.13.0",
    serial: 7,
    lineage,
    outputs: {},
    resources: [],
  })
  const resources = [
    ...[
      "azurerm_resource_group.share",
      "azurerm_container_app_environment.share",
      "azurerm_user_assigned_identity.reader",
    ].map((address) => ({ address, values: {} })),
    { address: "azurerm_storage_account.exports", values: { name: "samplehubpub" } },
    { address: "azurerm_storage_container.exports", values: { name: "public-share-exports" } },
    ...(reader ? [{ address: "azurerm_container_app.reader[0]", values: reader }] : []),
    ...(domain
      ? [
          {
            address: "azurerm_container_app_custom_domain.reader[0]",
            values: { name: "share.example.net" },
          },
        ]
      : []),
    ...(writer
      ? [
          {
            address: "azurerm_role_assignment.writer[0]",
            values: { principal_id: writerPrincipal },
          },
        ]
      : []),
  ]
  const imageOnly = reader
    ? {
        resource_changes: [
          update(
            "azurerm_container_app.reader[0]",
            reader,
            readerApp(newImage, {
              ingress: reader.ingress.length > 0,
              env: reader.template[0]!.container[0]!.env,
            }),
          ),
        ],
      }
    : { resource_changes: [] }
  const commands: string[][] = []
  const planVariables: Record<string, unknown>[] = []
  const logs: string[] = []
  const run: Run = async (executable, args) => {
    commands.push([executable, ...args])
    if (executable === "az") {
      const operation = args.slice(0, 4).join(" ")
      if (operation.startsWith("containerapp list"))
        return JSON.stringify([
          {
            env: [
              { name: "HUB_APPLICATION_ORIGIN", value: hubOrigin ?? customHubOrigin },
              ...Object.entries(hub).map(([name, value]) => ({ name, value })),
            ],
          },
        ])
      if (operation.startsWith("storage blob exists"))
        return JSON.stringify({ exists: stateExists })
      if (operation.startsWith("storage blob download")) {
        writeFileSync(args[args.indexOf("--file") + 1]!, savedState)
        return ""
      }
      if (operation === "storage blob lease acquire" || operation === "storage blob lease release")
        return ""
    }
    if (executable === "terraform") {
      const [, operation, ...rest] = args
      if (operation === "init") return ""
      if (operation === "state" && rest[0] === "pull")
        return JSON.stringify({ ...JSON.parse(savedState), lineage: openedLineage })
      if (operation === "show" && rest.length === 1)
        return JSON.stringify({ format_version: "1.0", values: { root_module: { resources } } })
      if (operation === "plan") {
        const file = rest.find((arg) => arg.startsWith("-var-file="))!.slice("-var-file=".length)
        planVariables.push(JSON.parse(readFileSync(file, "utf8")))
        return ""
      }
      if (operation === "show") return JSON.stringify(plan ?? imageOnly)
      if (operation === "apply") {
        if (applyFails) throw new Error("terraform apply failed")
        return ""
      }
    }
    throw new Error(`Unexpected command ${executable} ${args.join(" ")}`)
  }
  const keep = () =>
    keepPublicShare({
      run,
      variablesPath,
      image: newImage,
      state: {
        resourceGroup: "sample-hub-state",
        account: "replicastatesample",
        container: "terraform",
      },
      dataDirectory: join(directory, "terraform"),
      log: (message) => logs.push(message),
    })
  const ran = (...prefix: string[]) =>
    commands.filter((command) =>
      prefix.every((part, index) =>
        command[0] === "terraform"
          ? command[index + (index ? 1 : 0)] === part
          : command[index] === part,
      ),
    )
  const tfvars = () => readFileSync(variablesPath, "utf8")
  return { keep, commands, ran, planVariables, logs, tfvars }
}

describe("keepPublicShare", () => {
  it("runs no Terraform and leaves the release inputs unchanged when sharing was never set up", async () => {
    const s = scenario({ hub: {}, stateExists: false })
    const before = s.tfvars()

    await s.keep()

    assert.deepEqual(s.ran("terraform"), [])
    assert.equal(s.tfvars(), before)
  })

  it("blocks when Hub has public sharing settings but the saved state is missing", async () => {
    const s = scenario({ stateExists: false })

    await assert.rejects(s.keep(), /public-share\.tfstate is missing/)
    assert.deepEqual(s.ran("terraform"), [])
  })

  for (const [label, supplied] of [
    [
      "a GitHub Environment setting",
      { supplied: { HUB_PUBLIC_SHARE_ORIGIN: "https://manual.example.net" } },
    ],
    [
      "a GitHub Environment secret reference",
      { suppliedReferences: { HUB_PUBLIC_SHARE_ENABLED: { secret_id: "x" } } },
    ],
  ] as const)
    it(`blocks public sharing settings supplied as ${label} before any command`, async () => {
      const s = scenario(supplied)

      await assert.rejects(s.keep(), /from the GitHub Environment/)
      assert.deepEqual(s.commands, [])
    })

  it("copies Hub's share settings into the release and moves only the reader image under the release lease", async () => {
    const s = scenario()

    await s.keep()

    assert.deepEqual(JSON.parse(s.tfvars()).runtime_environment_variables, {
      HUB_TRUSTED_PROXY_HOPS: "1",
      PUBLIC_SETTING: "kept",
      ...sharingHub,
    })
    assert.equal(s.planVariables.length, 1)
    const variables = s.planVariables[0]!
    assert.equal(variables.image, newImage)
    assert.equal(variables.reader, "enabled")
    assert.equal(variables.custom_hostname, "share.example.net")
    assert.equal(variables.bind_custom_hostname, true)
    assert.equal(variables.writer_principal_id, writerPrincipal)
    const order = s.commands.map((command) => command.slice(0, 6).join(" "))
    const acquire = order.findIndex((command) => command.includes("lease acquire"))
    const apply = order.findIndex((command) => / apply /.test(` ${command} `))
    const release = order.findIndex((command) => command.includes("lease release"))
    assert.ok(acquire >= 0 && acquire < apply && apply < release)
  })

  it("keeps the non-production override for a Hub on its generated hostname", async () => {
    const hub = {
      ...sharingHub,
      HUB_PUBLIC_SHARE_ORIGIN: generatedOrigin,
      HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE: "true",
    }
    const s = scenario({ hub, hubOrigin: generatedHubOrigin })

    await s.keep()

    assert.equal(
      JSON.parse(s.tfvars()).runtime_environment_variables.HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE,
      "true",
    )
    assert.equal(s.ran("terraform", "apply").length, 1)
  })

  it("keeps sharing off: Hub keeps its storage settings and grant, and the reader stays without ingress", async () => {
    const env = readerEnvironment().filter(({ name }) => name !== "PUBLIC_SHARE_CUSTOM_ORIGIN")
    const s = scenario({
      hub: drainingHub,
      reader: readerApp(oldImage, { ingress: false, env }),
      domain: false,
    })

    await s.keep()

    assert.deepEqual(JSON.parse(s.tfvars()).runtime_environment_variables, {
      HUB_TRUSTED_PROXY_HOPS: "1",
      PUBLIC_SETTING: "kept",
      ...drainingHub,
    })
    assert.equal(s.planVariables[0]!.reader, "disabled")
    assert.equal(s.planVariables[0]!.writer_principal_id, writerPrincipal)
    assert.equal(s.planVariables[0]!.custom_hostname, null)
  })

  it("keeps Hub's storage settings and plans nothing after Remove", async () => {
    const s = scenario({ hub: drainingHub, reader: null, domain: false })

    await s.keep()

    assert.deepEqual(JSON.parse(s.tfvars()).runtime_environment_variables, {
      HUB_TRUSTED_PROXY_HOPS: "1",
      PUBLIC_SETTING: "kept",
      ...drainingHub,
    })
    assert.deepEqual(s.ran("terraform", "plan"), [])
    assert.deepEqual(s.ran("az", "storage", "blob", "lease"), [])
  })
})

describe("keepPublicShare blocks a release that disagrees with saved reader state", () => {
  for (const [label, options, message] of [
    [
      "Hub shares while the reader is off",
      { reader: readerApp(oldImage, { ingress: false, env: [] }) },
      /reader is not on/,
    ],
    ["Hub shares while the reader is removed", { reader: null }, /reader is not on/],
    [
      "Hub has storage settings without an explicit HUB_PUBLIC_SHARE_ENABLED",
      {
        hub: {
          HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "samplehubpub",
          HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "public-share-exports",
        },
      },
      /without HUB_PUBLIC_SHARE_ENABLED set to true or false/,
    ],
    [
      "Hub keeps storage settings but its export grant is not in saved state",
      { hub: drainingHub, writer: false },
      /export grant is not in saved state/,
    ],
    [
      "Hub's origin is not one of the reader's",
      { hub: { ...sharingHub, HUB_PUBLIC_SHARE_ORIGIN: "https://other.example.net" } },
      /the link origin/,
    ],
    [
      "Hub shares without a link origin and the reader has no custom domain",
      {
        hub: Object.fromEntries(
          Object.entries(sharingHub).filter(([name]) => name !== "HUB_PUBLIC_SHARE_ORIGIN"),
        ),
        reader: readerApp(oldImage, {
          env: readerEnvironment().filter(({ name }) => name !== "PUBLIC_SHARE_CUSTOM_ORIGIN"),
        }),
        domain: false,
      },
      /the link origin/,
    ],
    // Saved state, not the reader's settings, records the export storage.
    [
      "Hub and the reader agree on an export storage account that saved state does not have",
      {
        hub: { ...sharingHub, HUB_PUBLIC_SHARE_STORAGE_ACCOUNT: "otherpub" },
        reader: readerApp(oldImage, {
          env: readerEnvironment({ PUBLIC_SHARE_STORAGE_ACCOUNT: "otherpub" }),
        }),
      },
      /the export storage account/,
    ],
    [
      "the export container differs while the reader is removed",
      {
        hub: { ...drainingHub, HUB_PUBLIC_SHARE_STORAGE_CONTAINER: "other" },
        reader: null,
        domain: false,
      },
      /the export container/,
    ],
    [
      "a Hub on its generated hostname shares without the override",
      {
        hubOrigin: generatedHubOrigin,
        hub: { ...sharingHub, HUB_PUBLIC_SHARE_ORIGIN: generatedOrigin },
      },
      /without the non-production shared-site override/,
    ],
    [
      "the release inputs have no Hub origin",
      { hubOrigin: null },
      /release inputs have no HUB_APPLICATION_ORIGIN/,
    ],
    [
      "Hub's custom origin may be the same site as the reader's custom domain",
      { hubOrigin: "https://hub.example.net" },
      /may be the same site as the reader's custom domain/,
    ],
    [
      "a Hub on a custom domain has the override",
      { hub: { ...sharingHub, HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE: "true" } },
      /override is set, but Hub's origin is not a generated hostname/,
    ],
  ] as const)
    it(`blocks before planning when ${label} and leaves the inputs untouched`, async () => {
      const s = scenario(options)
      const before = s.tfvars()

      await assert.rejects(s.keep(), message)
      assert.equal(s.tfvars(), before)
      assert.deepEqual(s.ran("terraform", "plan"), [])
      assert.deepEqual(s.ran("terraform", "apply"), [])
    })

  it("blocks when Terraform opens a different state than the saved one", async () => {
    const s = scenario({ openedLineage: randomUUID() })

    await assert.rejects(s.keep(), /different state/)
    assert.deepEqual(s.ran("terraform", "plan"), [])
  })
})

describe("keepPublicShare accepts only an image change", () => {
  const before = readerApp(oldImage)
  for (const [label, change] of [
    [
      "removes Hub's grant",
      { address: "azurerm_role_assignment.writer[0]", change: { actions: ["delete"] } },
    ],
    [
      "updates the export storage",
      update("azurerm_storage_account.exports", {}, { shared_access_key_enabled: true }),
    ],
    [
      "changes the reader ingress",
      update("azurerm_container_app.reader[0]", before, { ...readerApp(newImage), ingress: [] }),
    ],
  ] as const)
    it(`blocks a plan that ${label} without taking the lease or applying`, async () => {
      const s = scenario({ plan: { resource_changes: [change] } })

      await assert.rejects(
        s.keep(),
        /Public sharing check failed: .*beyond moving the reader to the new image/,
      )
      assert.deepEqual(s.ran("terraform", "apply"), [])
      assert.deepEqual(s.ran("az", "storage", "blob", "lease"), [])
    })

  it("takes no lease and applies nothing when the reader already runs the image", async () => {
    const s = scenario({
      plan: {
        resource_changes: [
          { address: "azurerm_container_app.reader[0]", change: { actions: ["no-op"] } },
        ],
      },
    })

    await s.keep()

    assert.deepEqual(s.ran("terraform", "apply"), [])
    assert.deepEqual(s.ran("az", "storage", "blob", "lease"), [])
  })

  it("keeps the release lease when the apply fails", async () => {
    const s = scenario({ applyFails: true })

    await assert.rejects(s.keep(), /terraform apply failed/)
    assert.equal(s.ran("az", "storage", "blob", "lease", "acquire").length, 1)
    assert.deepEqual(s.ran("az", "storage", "blob", "lease", "release"), [])
    assert.ok(s.logs.some((message) => /lease is retained/.test(message)))
  })
})
