import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { mkdir, readFile, rm } from "node:fs/promises"
import { resolve } from "node:path"
import timers from "node:timers/promises"
import { pathToFileURL } from "node:url"
import { parseArgs, stripVTControlCharacters } from "node:util"

import { CommandExecutionError } from "../../installer/command/index.ts"
import { execToolSync } from "../../installer/command/exec-sync/index.ts"
import { describeCommand } from "../../installer/command/describe/index.ts"
import { transientLockFailure } from "../../installer/command/transient-lock-failure/index.ts"
import { transientFailure } from "../../installer/command/transient-failure/index.ts"
import { retryableCommand } from "../../installer/command/retry-read-only/index.ts"
import {
  ownLockLeft,
  releaseLeaseArgs,
  stateBlob,
} from "../../installer/command/own-lock-left/index.ts"
import { changesAccessCondition } from "../../terraform/access-condition/index.ts"
import { verifyTerraformWorkingDirectory } from "../../terraform/working-directory/index.ts"
import { privateDirectory } from "../../installer/private-files/index.ts"
import { stopHub } from "../stop-hub/index.ts"
import { keptSettingsChanged } from "./kept-settings/index.ts"
import type { ContainerApp, DeploymentPlan, Installation, JobExecution, Revision } from "./types.ts"

// Waits before rerunning a plan or apply that could not reach state storage to take its lock.
const lockRetryDelays = [10_000, 30_000, 60_000]

// Storage reset the connection while Terraform requested its state lock, so the command read and changed nothing.
class StateLockReset extends Error {}

// Terraform finished, but storage reset the connection while it released its own state lock.
class OwnLockLeft extends Error {
  readonly id: string
  constructor(message: string, id: string) {
    super(message)
    this.id = id
  }
}

// The child's error output, which stays private: it is only classified, never printed.
function childStderr(error: unknown): string | undefined {
  if (!(error instanceof Error) || !("stderr" in error)) return undefined
  const { stderr } = error
  return typeof stderr === "string"
    ? stripVTControlCharacters(stderr)
    : Buffer.isBuffer(stderr)
      ? stripVTControlCharacters(stderr.toString("utf8"))
      : undefined
}

// The release script runs commands synchronously, so it waits between retries without returning to the event loop.
const pause = (milliseconds: number) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds)

export async function deployHub(
  args: string[] = process.argv.slice(2),
  // Waits before retrying a read-only or repeatable command after a transient network error.
  { retryDelays = [2_000, 5_000, 10_000] }: { retryDelays?: readonly number[] } = {},
): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      subscription: { type: "string" },
      backend: { type: "string" },
      variables: { type: "string" },
      image: { type: "string" },
      "accept-maintenance": { type: "boolean" },
      // Settings a workflow release copied from the running Hub; rechecked under the release lease.
      "keep-live-prefix": { type: "string", multiple: true },
      help: { type: "boolean" },
    },
  })
  if (values.help) {
    console.log(
      "Usage: node infrastructure/azure/deploy-hub/index.ts bootstrap|release " +
        "--subscription ID --backend FILE --variables FILE --image REGISTRY/IMAGE@sha256:DIGEST " +
        "[--accept-maintenance] [--keep-live-prefix HUB_EXAMPLE_ ...]",
    )
    return
  }
  const operation = positionals[0]
  if (positionals.length !== 1 || !operation || !["bootstrap", "release"].includes(operation)) {
    throw new Error("Choose exactly one operation: bootstrap or release.")
  }
  const { subscription, backend, variables, image } = values
  if (!subscription || !backend || !variables || !image) {
    throw new Error("Supply --subscription, --backend, --variables, and --image.")
  }
  if (!/^[a-z0-9][a-z0-9.:/-]+@sha256:[a-f0-9]{64}$/.test(image)) {
    throw new Error("--image must name an immutable SHA-256 digest.")
  }
  const keptPrefixes = values["keep-live-prefix"] ?? []
  if (keptPrefixes.some((prefix) => !/^HUB_[A-Z0-9_]*_$/.test(prefix))) {
    throw new Error("--keep-live-prefix must name a Hub setting prefix ending in an underscore.")
  }
  if (operation !== "bootstrap" && !values["accept-maintenance"]) {
    throw new Error("Releases stop Hub. Supply --accept-maintenance.")
  }

  const subscriptionId = subscription
  const variablesPath = resolve(variables)
  const root = resolve(import.meta.dirname, "..")
  const planDirectory = resolve(root, process.env.TF_DATA_DIR || ".terraform")
  // Each plan gets its own file, so an apply can only use the plan that was just made and checked.
  let planPath: string | undefined
  const previousMask = process.umask(0o077)
  let lease: string | undefined
  let renewLease: (() => void) | undefined
  // How far this release got with Hub: whether its old revisions stopped and whether rollout started.
  let hub: "stopping" | "stopped" | "rolling-out" | undefined
  // Whether the setup job may have changed the database.
  let setupStarted = false

  function command(executable: string, arguments_: string[], capture = false): string {
    for (let attempt = 0; ; attempt++) {
      try {
        const output = execToolSync(executable, arguments_, {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          maxBuffer: 32 * 1024 * 1024,
        })
        return capture ? (output?.trim() ?? "") : ""
      } catch (error) {
        // Child errors and output can contain credentials and release lease arguments.
        const exitCode =
          error instanceof Error &&
          "status" in error &&
          typeof error.status === "number" &&
          Number.isInteger(error.status) &&
          error.status > 0
            ? error.status
            : undefined
        const tool = executable === "terraform" ? "Terraform" : "Azure"
        const message = `${tool} command failed: ${describeCommand(executable, arguments_).label}${exitCode === undefined ? "" : ` (exit code ${exitCode})`}. Tool output remains private; inspect the installation through authorized tooling.`
        const failure = new CommandExecutionError(message, false, exitCode, childStderr(error))
        if (executable === "terraform" && transientLockFailure(failure))
          throw new StateLockReset(message)
        const own = executable === "terraform" ? ownLockLeft(failure) : undefined
        if (own) throw new OwnLockLeft(message, own)
        if (
          attempt < retryDelays.length &&
          transientFailure(failure) &&
          retryableCommand(executable, arguments_)
        ) {
          const wait = retryDelays[attempt]!
          console.warn(
            `${describeCommand(executable, arguments_).label} hit a transient network error. Retrying in ${Math.ceil(wait / 1_000)}s (retry ${attempt + 1} of ${retryDelays.length}).`,
          )
          pause(wait)
          continue
        }
        throw new Error(message)
      }
    }
  }
  // Releases the state blob's lease that Terraform took for this run, by its lock ID; Azure refuses any other run's lease.
  function releaseOwnLock(id: string): boolean {
    const blob = stateBlob(readFileSync(resolve(backend!), "utf8"))
    if (!blob) return false
    for (let attempt = 0; ; attempt++) {
      try {
        execToolSync("az", releaseLeaseArgs(blob, id, subscriptionId), {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        })
        return true
      } catch (error) {
        const stderr = childStderr(error)
        if (/LeaseNotPresent/i.test(stderr ?? "")) return true
        if (
          attempt >= retryDelays.length ||
          !transientFailure(new CommandExecutionError("", false, 1, stderr))
        )
          return false
        pause(retryDelays[attempt]!)
      }
    }
  }
  function terraform(arguments_: string[], capture = false): string {
    return command("terraform", [`-chdir=${root}`, ...arguments_], capture)
  }
  // Terraform takes the state lock before it reads or changes anything, so the same command can run again.
  // Before each retry, renewing the release lease proves no operator cleared it during the wait.
  async function terraformLocking(arguments_: string[]): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        terraform(arguments_)
        return
      } catch (error) {
        if (
          error instanceof OwnLockLeft &&
          attempt < lockRetryDelays.length &&
          releaseOwnLock(error.id)
        ) {
          // Only the lock release failed: an apply finished and saved state, and a plan can simply run again.
          console.warn(
            `Terraform finished, but the connection to state storage failed while it released its state lock. The release script released that lock itself${arguments_[0] === "apply" ? "; the changes were applied." : " and is planning again."}`,
          )
          // Proves no operator cleared the release lease while this waited.
          renewLease?.()
          if (arguments_[0] === "apply") return
          continue
        }
        if (!(error instanceof StateLockReset) || attempt >= lockRetryDelays.length) throw error
        const wait = lockRetryDelays[attempt]!
        console.warn(
          `Terraform could not take the state lock because the connection to state storage failed; nothing changed. Retrying in ${wait / 1_000}s (retry ${attempt + 1} of ${lockRetryDelays.length}).`,
        )
        await timers.setTimeout(wait)
        renewLease?.()
      }
    }
  }
  function parseOutput<T>(output: string, operation: string): T {
    try {
      return JSON.parse(output) as T
    } catch {
      throw new Error(
        `${operation} returned invalid JSON. Tool output remains private; inspect the installation through authorized tooling.`,
      )
    }
  }
  function azureCommand(...arguments_: string[]): string {
    return command(
      "az",
      [...arguments_, "--subscription", subscriptionId, "--only-show-errors", "--output", "json"],
      true,
    )
  }
  function azure<T>(...arguments_: string[]): T {
    return parseOutput<T>(azureCommand(...arguments_), describeCommand("az", arguments_).label)
  }
  function readInstallation(): Installation {
    const installation = parseOutput<Installation>(
      terraform(["output", "-json", "installation"], true),
      describeCommand("terraform", ["output", "-json", "installation"]).label,
    )
    if (installation.subscription_id !== subscription) {
      throw new Error("The selected subscription does not match this Terraform state.")
    }
    return installation
  }
  function verifyOwnership(installation: Installation): void {
    const group = azure<{ tags?: Record<string, string> }>(
      "group",
      "show",
      "--name",
      installation.resource_group,
    )
    const expected = {
      application: "replica-hub",
      managed_by: "terraform",
      installation: installation.name,
      owner: installation.owner,
    }
    if (Object.entries(expected).some(([key, value]) => group.tags?.[key] !== value)) {
      throw new Error("Resource group ownership does not match this installation.")
    }
  }
  function appArguments(installation: Installation): string[] {
    return ["--name", installation.app_name, "--resource-group", installation.resource_group]
  }
  function jobArguments(installation: Installation): string[] {
    return ["--name", installation.setup_job_name, "--resource-group", installation.resource_group]
  }
  function blobArguments(installation: Installation): string[] {
    return [
      "--account-name",
      installation.storage_account,
      "--container-name",
      installation.release_container,
      "--blob-name",
      installation.release_blob,
      "--auth-mode",
      "login",
    ]
  }
  async function plan(
    deploy: boolean,
    installation?: Installation,
    { target, refreshOnly = false }: { target?: string; refreshOnly?: boolean } = {},
  ): Promise<DeploymentPlan> {
    if (planPath) await rm(planPath, { force: true })
    planPath = resolve(planDirectory, `deployment-${randomUUID()}.tfplan`)
    const arguments_ = [
      "plan",
      ...(refreshOnly ? ["-refresh-only"] : []),
      "-input=false",
      "-lock-timeout=60s",
      `-var-file=${variablesPath}`,
      `-var=image=${image}`,
      `-var=deploy_hub=${deploy}`,
      `-out=${planPath}`,
    ]
    if (target) arguments_.push(`-target=${target}`)
    if (operation === "release") arguments_.push("-var=reuse_existing_postgres_admin_password=true")
    await terraformLocking(arguments_)
    const planned = parseOutput<DeploymentPlan>(
      terraform(["show", "-json", planPath], true),
      describeCommand("terraform", ["show", "-json", planPath]).label,
    )
    if (
      refreshOnly &&
      planned.resource_changes?.some(({ change }) =>
        change.actions.some((action) => action !== "no-op" && action !== "read"),
      )
    ) {
      throw new Error("The state refresh would change resources. Review the plan separately.")
    }
    if (planned.resource_changes?.some(({ change }) => change.actions.includes("delete"))) {
      throw new Error(
        "Release plans cannot delete or replace resources. Review recovery separately.",
      )
    }
    if (planned.resource_changes?.some(changesAccessCondition)) {
      throw new Error(
        "Release plans cannot change a role assignment's access condition. Review the grant separately.",
      )
    }
    if (planned.variables.subscription_id?.value !== subscription) {
      throw new Error("The variable file selects a different subscription.")
    }
    if (installation && planned.variables.name?.value !== installation.name) {
      throw new Error("The variable file selects a different installation.")
    }
    return planned
  }
  async function apply(): Promise<void> {
    if (!planPath) throw new Error("No checked Terraform plan is ready to apply.")
    const path = planPath
    planPath = undefined
    try {
      await terraformLocking(["apply", "-input=false", "-lock-timeout=60s", path])
    } finally {
      await rm(path, { force: true })
    }
  }
  async function setup(installation: Installation): Promise<void> {
    const execution = azure<JobExecution>(
      "containerapp",
      "job",
      "start",
      ...jobArguments(installation),
    )
    const deadline = performance.now() + 1_920_000
    while (performance.now() < deadline) {
      const result = azure<JobExecution>(
        "containerapp",
        "job",
        "execution",
        "show",
        ...jobArguments(installation),
        "--job-execution-name",
        execution.name,
      )
      if (result.properties.status === "Succeeded") return
      if (["Failed", "Stopped", "Canceled"].includes(result.properties.status)) {
        throw new Error("Setup failed. Hub remains stopped; inspect the setup execution.")
      }
      await timers.setTimeout(5_000)
    }
    throw new Error("Setup timed out. Check or stop the execution before releasing the lock.")
  }
  function authenticationConfigured(planned: DeploymentPlan): boolean {
    const environment = planned.variables.runtime_environment_variables?.value
    const references = planned.variables.runtime_secret_references?.value
    const publicSettings =
      typeof environment === "object" && environment !== null
        ? (environment as Record<string, unknown>)
        : {}
    const secretReferences =
      typeof references === "object" && references !== null
        ? (references as Record<string, unknown>)
        : {}
    const githubClientId =
      planned.variables.github_client_id?.value ?? publicSettings.GITHUB_CLIENT_ID
    const githubConfigured =
      typeof githubClientId === "string" &&
      githubClientId.length > 0 &&
      Object.hasOwn(secretReferences, "GITHUB_CLIENT_SECRET")
    const entraConfigured =
      typeof publicSettings.ENTRA_OIDC_ISSUER === "string" &&
      publicSettings.ENTRA_OIDC_ISSUER.length > 0 &&
      typeof publicSettings.ENTRA_OIDC_CLIENT_ID === "string" &&
      publicSettings.ENTRA_OIDC_CLIENT_ID.length > 0
    return githubConfigured || entraConfigured
  }
  async function waitReady(
    installation: Installation,
    expectsAuthenticationProviders: boolean,
  ): Promise<void> {
    const app = azure<ContainerApp>("containerapp", "show", ...appArguments(installation))
    const revision = app?.properties?.latestRevisionName
    if (typeof revision !== "string" || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(revision)) {
      throw new Error(
        "Azure did not return a valid latest Hub revision. Keep the release lock and investigate.",
      )
    }
    const current = azure<Revision>(
      "containerapp",
      "revision",
      "show",
      ...appArguments(installation),
      "--revision",
      revision,
    )
    if (current?.name !== revision || typeof current?.properties?.active !== "boolean") {
      throw new Error(
        "Azure did not confirm the latest Hub revision's activation state. Keep the release lock and investigate.",
      )
    }
    if (
      !Array.isArray(current.properties.template?.containers) ||
      current.properties.template.containers.length !== 1 ||
      current.properties.template.containers[0]?.image !== image
    ) {
      throw new Error(
        "Azure did not confirm the latest Hub revision uses the released image digest. Keep the release lock and investigate.",
      )
    }
    if (!current.properties.active) {
      azureCommand(
        "containerapp",
        "revision",
        "activate",
        ...appArguments(installation),
        "--revision",
        revision,
      )
    }
    const deadline = performance.now() + 300_000
    let ready = false
    while (performance.now() < deadline) {
      const latest = azure<ContainerApp>("containerapp", "show", ...appArguments(installation))
      if (latest.properties.latestReadyRevisionName === revision) {
        try {
          const response = await fetch(`${installation.url}/api/ready`, {
            signal: AbortSignal.timeout(10_000),
          })
          await response.body?.cancel()
          if (response.status === 200) {
            ready = true
            break
          }
          console.warn(`Hub readiness returned HTTP ${response.status}; retrying.`)
        } catch (error) {
          if (
            !(error instanceof TypeError) &&
            !(error instanceof DOMException && error.name === "TimeoutError")
          )
            throw error
          console.warn("Hub readiness request failed; retrying.")
        }
      }
      if (ready) break
      await timers.setTimeout(5_000)
    }
    if (!ready) throw new Error("Hub did not become ready. Keep the release lock and investigate.")

    for (const [path, validate] of [
      ["/api/health", async (response: Response) => response.status === 200],
      [
        "/api/auth/providers",
        async (response: Response) => {
          if (response.status === 404) return !expectsAuthenticationProviders
          if (response.status !== 200) return false
          const value: unknown = await response.json()
          return (
            typeof value === "object" &&
            value !== null &&
            "providers" in value &&
            Array.isArray(value.providers) &&
            value.providers.every((provider) => provider === "github" || provider === "entra")
          )
        },
      ],
    ] as const) {
      let response: Response
      try {
        response = await fetch(`${installation.url}${path}`, {
          signal: AbortSignal.timeout(10_000),
        })
      } catch {
        throw new Error(
          `Hub post-deployment check ${path} failed before receiving an HTTP response. Keep the release lock and investigate.`,
        )
      }
      let valid = false
      try {
        valid = await validate(response)
      } catch {
        valid = false
      } finally {
        if (!response.bodyUsed) await response.body?.cancel()
      }
      if (!valid)
        throw new Error(
          `Hub post-deployment check ${path} returned HTTP ${response.status} with an invalid response. Keep the release lock and investigate.`,
        )
    }
  }

  try {
    if (process.platform === "win32") {
      await verifyTerraformWorkingDirectory(root)
      await privateDirectory(planDirectory)
    } else await mkdir(planDirectory, { recursive: true, mode: 0o700 })
    terraform(["init", "-input=false", `-backend-config=${resolve(backend)}`])
    if (azure<{ id: string }>("account", "show").id !== subscription) {
      throw new Error("Azure returned a different subscription.")
    }
    if (operation === "bootstrap") {
      if (terraform(["state", "list"], true).trim()) {
        throw new Error(
          "Infrastructure already exists. Use release; review partial bootstrap recovery separately.",
        )
      }
      await plan(false)
      await apply()
      console.log("Infrastructure is ready. Hub is not running. Run release to apply setup first.")
      return
    }
    let installation = readInstallation()
    verifyOwnership(installation)
    const acquired = azure<unknown>(
      "storage",
      "blob",
      "lease",
      "acquire",
      ...blobArguments(installation),
      "--lease-duration",
      "-1",
    )
    if (typeof acquired !== "string" || !acquired) {
      throw new Error("Azure did not return a release lease ID.")
    }
    lease = acquired
    const held = { installation, lease }
    renewLease = () => {
      azureCommand(
        "storage",
        "blob",
        "lease",
        "renew",
        ...blobArguments(held.installation),
        "--lease-id",
        held.lease,
      )
    }
    installation = readInstallation()
    verifyOwnership(installation)
    if (keptPrefixes.length && installation.app_created) {
      const live = azure<{ name?: unknown; value?: unknown }[] | null>(
        "containerapp",
        "show",
        ...appArguments(installation),
        "--query",
        "properties.template.containers[?name=='hub'] | [0].env",
      )
      const released = JSON.parse(await readFile(variablesPath, "utf8")) as {
        runtime_environment_variables?: Record<string, string>
      }
      const changed = keptSettingsChanged(
        live,
        released.runtime_environment_variables,
        keptPrefixes,
      )
      if (changed) {
        // Nothing has stopped yet, so the lease is not needed for recovery.
        azureCommand(
          "storage",
          "blob",
          "lease",
          "release",
          ...blobArguments(installation),
          "--lease-id",
          lease,
        )
        lease = undefined
        throw new Error(changed)
      }
    }
    const executions = azure<JobExecution[]>(
      "containerapp",
      "job",
      "execution",
      "list",
      ...jobArguments(installation),
    )
    if (
      executions.some(
        ({ properties }) =>
          !["Succeeded", "Failed", "Stopped", "Canceled"].includes(properties.status),
      )
    ) {
      throw new Error("A setup execution is still running; do not start another release.")
    }
    // Terraform cannot show a targeted plan while untargeted resources keep state that an earlier provider wrote, so
    // save refreshed state first. This changes no Azure resources, and Hub keeps serving if it fails.
    await plan(installation.app_created, installation, { refreshOnly: true })
    await apply()
    // Terraform must not update the app until the entire setup sequence succeeds. The setup plan is checked while Hub
    // still serves and applied once it has stopped; stopping Hub doesn't write Terraform state, so the plan stays current.
    await plan(installation.app_created, installation, {
      target: "azurerm_container_app_job.setup",
    })
    if (installation.app_created) {
      hub = "stopping"
      await stopHub({
        name: installation.app_name,
        resourceGroup: installation.resource_group,
        command: (...args) =>
          args[2] === "deactivate" ? azureCommand(...args) : azure<unknown>(...args),
      })
      hub = "stopped"
    }
    await apply()
    setupStarted = true
    await setup(installation)
    const rollout = await plan(true, installation)
    if (hub) hub = "rolling-out"
    await apply()
    installation = readInstallation()
    await waitReady(installation, authenticationConfigured(rollout))
    hub = undefined
    renewLease = undefined
    azureCommand(
      "storage",
      "blob",
      "lease",
      "release",
      ...blobArguments(installation),
      "--lease-id",
      lease,
    )
    lease = undefined
    console.log("Hub is ready. The maintenance window is complete.")
  } catch (error) {
    if (lease)
      console.error(
        "The infinite release lease is retained. Verify all processes and setup executions have stopped before an operator breaks the lease.",
      )
    if (hub) console.error(stoppedHubRecovery(hub, setupStarted))
    throw error
  } finally {
    try {
      if (planPath) await rm(planPath, { force: true })
    } finally {
      process.umask(previousMask)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await deployHub()
  } catch (error) {
    console.error("Deployment stopped:", error instanceof Error ? error.message : "Unknown failure")
    process.exitCode = 1
  }
}

// How to bring back the Hub that a failed release stopped, without naming resources. The release doesn't reactivate it: it keeps
// the release lease, whose recovery expects Hub stopped, and after setup starts only an operator can judge whether the old image
// fits the schema.
export function stoppedHubRecovery(
  hub: "stopping" | "stopped" | "rolling-out",
  setupStarted: boolean,
): string {
  const retry =
    "The next Update stops Hub again through its guided lock recovery before it clears the release lease and retries."
  if (hub === "stopping")
    return `Hub's shutdown did not finish, so some revisions may still run. Check every revision and its replicas before restoring one revision. ${retry}`
  if (hub === "rolling-out")
    return `The new revision may already be running. Check revisions, replicas and traffic before reactivating an older revision, and keep only one active. ${retry}`
  return [
    "Hub is stopped: this release stopped its revisions and failed before rollout.",
    setupStarted
      ? "Database setup started, so migrations may have changed the database. Confirm the setup execution has ended, then reactivate the previous revision only if its image works with the current schema; otherwise fix the failure and release again."
      : "Database setup did not start, so the previous revision still matches the database and is safe to reactivate.",
    `To restore service, reactivate only the revision that served before, which is still Hub's latest revision, with az containerapp revision activate. ${retry}`,
  ].join("\n")
}
