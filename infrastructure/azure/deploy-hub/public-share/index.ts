import childProcess from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"

import { describeCommand } from "../../../installer/command/describe/index.ts"
import {
  isGeneratedHost,
  mayBeSameSite,
  ownedHubShareSettings,
} from "../../install/public-share/hub-environment/index.ts"
import { guardPreviewState } from "../../install/private-preview/state-guard/index.ts"
import { snapshotFromState } from "../../../terraform/state-snapshot/index.ts"
import { onlyImageChange, type Run } from "../private-preview/index.ts"

type Env = { name?: unknown; value?: unknown }
type Variables = {
  subscription_id: string
  name: string
  owner: string
  location: string
  resource_group_name: string
  acr_id: string
  hub_application_origin?: string
  runtime_environment_variables?: Record<string, string>
  runtime_secret_references?: Record<string, unknown>
}

const owned: readonly string[] = ownedHubShareSettings
const shareRoot = resolve(import.meta.dirname, "../../public-share")

const block = (reason: string): never => {
  throw new Error(
    `Public sharing check failed: ${reason} Hub was not released. Use setup Update to change public sharing.`,
  )
}

/*
 * Keeps public sharing exactly as setup Update left it. Copies Hub's current public sharing
 * settings into the release inputs, checks them against the reader's saved state, and moves the
 * reader to the new image with a plan that may change nothing else.
 */
export async function keepPublicShare({
  run,
  variablesPath,
  image,
  state,
  dataDirectory,
  log = console.log,
}: {
  run: Run
  variablesPath: string
  image: string
  state: { resourceGroup: string; account: string; container: string }
  dataDirectory: string
  log?(message: string): void
}): Promise<void> {
  const variables = JSON.parse(await readFile(variablesPath, "utf8")) as Variables
  const environment = { ...variables.runtime_environment_variables }
  const supplied = owned.filter(
    (key) => key in environment || key in (variables.runtime_secret_references ?? {}),
  )
  if (supplied.length)
    block(
      `remove ${supplied.join(", ")} from the GitHub Environment; the release copies them from Hub.`,
    )
  const azure = (...args: string[]) =>
    run("az", [
      ...args,
      "--subscription",
      variables.subscription_id,
      "--only-show-errors",
      "--output",
      "json",
    ])
  const read = async <T>(...args: string[]) => JSON.parse(await azure(...args)) as T

  const apps = await read<{ env?: Env[] | null }[]>(
    "containerapp",
    "list",
    "--resource-group",
    variables.resource_group_name,
    "--query",
    `[?name=='${variables.name}-hub'].{env:properties.template.containers[?name=='hub'] | [0].env}`,
  )
  if (!Array.isArray(apps) || apps.length > 1) block("Hub's current settings could not be read.")
  const live = new Map<string, string>()
  for (const { name, value } of apps[0]?.env ?? [])
    if (typeof name === "string" && typeof value === "string") live.set(name, value)
  const hubSettings = Object.fromEntries(
    owned.flatMap((key) => (live.has(key) ? [[key, live.get(key)!]] : [])),
  )

  const key = `${variables.name}/public-share.tfstate`
  const { exists } = await read<{ exists?: unknown }>(
    "storage",
    "blob",
    "exists",
    "--account-name",
    state.account,
    "--container-name",
    state.container,
    "--name",
    key,
    "--auth-mode",
    "login",
  )
  if (typeof exists !== "boolean")
    block("Azure did not confirm whether saved public sharing state exists.")
  if (!exists) {
    if (Object.keys(hubSettings).length)
      block(`Hub has public sharing settings but ${key} is missing.`)
    log("Public sharing is not set up; nothing to keep.")
    return
  }

  await mkdir(dataDirectory, { recursive: true, mode: 0o700 })
  const terraform = (...args: string[]) => run("terraform", [`-chdir=${shareRoot}`, ...args])
  const guard = await guardPreviewState({
    azure,
    directory: dataDirectory,
    target: { account: state.account, container: state.container, key },
    resourcesExist: async () => true,
    subject: "Public sharing",
  })
  const backend = join(dataDirectory, "public-share-backend.hcl")
  await writeFile(
    backend,
    [
      `resource_group_name = ${JSON.stringify(state.resourceGroup)}`,
      `storage_account_name = ${JSON.stringify(state.account)}`,
      `container_name = ${JSON.stringify(state.container)}`,
      `key = ${JSON.stringify(key)}`,
      "use_azuread_auth = true",
      "use_oidc = true",
      "",
    ].join("\n"),
    { mode: 0o600 },
  )
  await terraform("init", "-input=false", "-lock-timeout=60s", `-backend-config=${backend}`)
  const saved: unknown = JSON.parse(await terraform("state", "pull"))
  guard.verify(saved)
  const snapshot = snapshotFromState(saved)
  const resources = snapshot.values?.root_module?.resources ?? []
  const find = (address: string) =>
    resources.find((resource) => resource.address === address)?.values
  const app = find("azurerm_container_app.reader[0]")
  const container = (app?.template as { container?: { env?: Env[] }[] }[] | undefined)?.[0]
    ?.container?.[0]
  const readerEnv = new Map(
    (container?.env ?? []).flatMap(({ name, value }) =>
      typeof name === "string" && typeof value === "string" ? [[name, value]] : [],
    ),
  )
  const enabled = Boolean((app?.ingress as unknown[] | undefined)?.length)
  const domain = find("azurerm_container_app_custom_domain.reader[0]")?.name
  const writerPrincipal = find("azurerm_role_assignment.writer[0]")?.principal_id

  // Hub refuses storage settings without an explicit HUB_PUBLIC_SHARE_ENABLED.
  const sharing = hubSettings.HUB_PUBLIC_SHARE_ENABLED
  if (Object.keys(hubSettings).length) {
    if (sharing !== "true" && sharing !== "false")
      block(
        "Hub has public sharing settings without HUB_PUBLIC_SHARE_ENABLED set to true or false.",
      )
    if (typeof writerPrincipal !== "string")
      block("Hub has public sharing settings, but its export grant is not in saved state.")
    const mismatched = [
      [
        "the export storage account",
        hubSettings.HUB_PUBLIC_SHARE_STORAGE_ACCOUNT,
        find("azurerm_storage_account.exports")?.name,
      ],
      [
        "the export container",
        hubSettings.HUB_PUBLIC_SHARE_STORAGE_CONTAINER,
        find("azurerm_storage_container.exports")?.name,
      ],
    ]
      .filter(([, hub, saved]) => typeof hub !== "string" || hub !== saved)
      .map(([label]) => label)
    if (mismatched.length) block(`Hub and saved state disagree on ${mismatched.join(", ")}.`)
  }
  if (sharing === "true") {
    if (!enabled) block("Hub shares Builds publicly, but the reader is not on.")
    const origins = [
      readerEnv.get("PUBLIC_SHARE_GENERATED_ORIGIN"),
      readerEnv.get("PUBLIC_SHARE_CUSTOM_ORIGIN"),
    ].filter((origin): origin is string => typeof origin === "string")
    const linkOrigin = hubSettings.HUB_PUBLIC_SHARE_ORIGIN
    if (typeof linkOrigin !== "string" || !origins.includes(linkOrigin))
      block("Hub and the reader disagree on the link origin.")
    // The origin this release gives Hub, which Hub compares with the link origin at startup.
    const hubOrigin = variables.hub_application_origin ?? environment.HUB_APPLICATION_ORIGIN
    if (typeof hubOrigin !== "string" || !URL.canParse(hubOrigin))
      block("the release inputs have no HUB_APPLICATION_ORIGIN, which Hub needs to share Builds.")
    const hubHost = new URL(hubOrigin!).hostname
    const generatedHub = isGeneratedHost(hubHost)
    const customLinkHost = readerEnv.get("PUBLIC_SHARE_CUSTOM_ORIGIN")
    if (!generatedHub && customLinkHost && mayBeSameSite(hubHost, new URL(customLinkHost).hostname))
      block(`Hub's origin ${hubOrigin} may be the same site as the reader's custom domain.`)
    if (generatedHub !== (hubSettings.HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE === "true"))
      block(
        generatedHub
          ? "Hub would share from a generated hostname without the non-production shared-site override."
          : "the shared-site override is set, but Hub's origin is not a generated hostname.",
      )
  }

  await writeFile(
    variablesPath,
    JSON.stringify({
      ...variables,
      runtime_environment_variables: { ...environment, ...hubSettings },
    }),
    { mode: 0o600 },
  )

  if (!app) {
    log("The share reader app is removed; Hub's public sharing settings were kept.")
    return
  }
  const shareVariables = join(dataDirectory, "public-share.tfvars.json")
  await writeFile(
    shareVariables,
    JSON.stringify({
      subscription_id: variables.subscription_id,
      resource_group_name: variables.resource_group_name,
      location: variables.location,
      name: variables.name,
      owner: variables.owner,
      acr_id: variables.acr_id,
      registry_server: image.split("/")[0],
      image,
      reader: enabled ? "enabled" : "disabled",
      custom_hostname: typeof domain === "string" ? domain : null,
      bind_custom_hostname: typeof domain === "string",
      writer_principal_id: typeof writerPrincipal === "string" ? writerPrincipal : null,
    }),
    { mode: 0o600 },
  )
  const planPath = join(dataDirectory, `public-share-${randomUUID()}.tfplan`)
  try {
    await terraform(
      "plan",
      "-input=false",
      "-lock-timeout=60s",
      `-var-file=${shareVariables}`,
      `-out=${planPath}`,
    )
    const plan = JSON.parse(await terraform("show", "-json", planPath)) as Parameters<
      typeof onlyImageChange
    >[0]
    if (!onlyImageChange(plan, image, block)) {
      log("The share reader already runs this image.")
      return
    }
    const releaseLock = [
      "--account-name",
      `${variables.name.replaceAll("-", "")}hub`,
      "--container-name",
      "releases",
      "--blob-name",
      "deployment.lock",
      "--auth-mode",
      "login",
    ]
    const lease = randomUUID()
    await azure(
      "storage",
      "blob",
      "lease",
      "acquire",
      ...releaseLock,
      "--lease-duration",
      "-1",
      "--proposed-lease-id",
      lease,
    )
    try {
      guard.verify(JSON.parse(await terraform("state", "pull")))
      await terraform("apply", "-input=false", "-lock-timeout=60s", planPath)
      guard.verify(JSON.parse(await terraform("state", "pull")))
    } catch (error) {
      log(
        "The release lease is retained. Verify the share reader and saved state before an operator breaks it.",
      )
      throw error
    }
    await azure("storage", "blob", "lease", "release", ...releaseLock, "--lease-id", lease)
    log("The share reader now runs the release image.")
  } finally {
    await rm(planPath, { force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({
    options: {
      variables: { type: "string" },
      image: { type: "string" },
      "state-resource-group": { type: "string" },
      "state-account": { type: "string" },
      "state-container": { type: "string" },
    },
  })
  const run: Run = async (executable, args) => {
    try {
      return childProcess.execFileSync(executable, args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: 32 * 1024 * 1024,
      })
    } catch {
      // Tool output can contain credentials and lease identifiers.
      throw new Error(
        `${describeCommand(executable, args).label} failed. Tool output remains private.`,
      )
    }
  }
  try {
    if (process.platform === "win32")
      block("Use the guided Update on Windows. The standalone release helper runs on Unix.")
    const required = (name: keyof typeof values) => values[name] ?? block(`--${name} is required.`)
    const image = required("image")
    if (!/^[a-z0-9][a-z0-9.:/-]+@sha256:[a-f0-9]{64}$/.test(image))
      block("--image must name an immutable digest.")
    await keepPublicShare({
      run,
      variablesPath: resolve(required("variables")),
      image,
      state: {
        resourceGroup: required("state-resource-group"),
        account: required("state-account"),
        container: required("state-container"),
      },
      dataDirectory: resolve(process.env.TF_DATA_DIR ?? ".terraform"),
    })
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Unknown failure")
    process.exitCode = 1
  }
}
