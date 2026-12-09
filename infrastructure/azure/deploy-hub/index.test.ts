import assert from "node:assert/strict"
import childProcess from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, resolve } from "node:path"
import { afterEach, beforeEach, describe, it, mock } from "node:test"
import timers from "node:timers/promises"
import { inspect } from "node:util"

import { describeCommand } from "../../installer/command/describe/index.ts"
import { deployHub } from "./index.ts"

const terraformRoot = resolve(import.meta.dirname, "..")
const deploymentImage = `example.azurecr.io/hub@sha256:${"a".repeat(64)}`
let fixtureDirectory: string
let previousDataDirectory: string | undefined
let previousMask: number
let defaultDirectoryExisted: boolean

beforeEach(() => {
  previousDataDirectory = process.env.TF_DATA_DIR
  previousMask = process.umask()
  defaultDirectoryExisted = existsSync(resolve(terraformRoot, ".terraform"))
  fixtureDirectory = resolve(terraformRoot, `.deploy-hub-test-${randomUUID()}`)
  mkdirSync(fixtureDirectory, { mode: 0o700 })
  process.env.TF_DATA_DIR = resolve(fixtureDirectory, "terraform")
})

afterEach(() => {
  mock.restoreAll()
  if (previousDataDirectory === undefined) delete process.env.TF_DATA_DIR
  else process.env.TF_DATA_DIR = previousDataDirectory
  process.umask(previousMask)
  rmSync(fixtureDirectory, { recursive: true, force: true })
  const callerDirectory = resolve(basename(fixtureDirectory))
  if (callerDirectory !== fixtureDirectory)
    rmSync(callerDirectory, { recursive: true, force: true })
  if (!defaultDirectoryExisted)
    rmSync(resolve(terraformRoot, ".terraform"), { recursive: true, force: true })
})

function installationScenario({
  appCreated = true,
  setupStatus = "Succeeded",
  lockAvailable = true,
  releaseError,
  appResponse = {
    properties: {
      latestRevisionName: "test-hub--latest",
      latestReadyRevisionName: "test-hub--latest",
    },
  },
  revisionResponse = {
    name: "test-hub--latest",
    properties: {
      active: true,
      template: { containers: [{ image: deploymentImage }] },
    },
  },
  httpStatuses = [200],
  healthStatus = 200,
  healthBody = null,
  authenticationStatus = 200,
  authenticationBody = { providers: ["github", "entra"] },
  authenticationConfigured = false,
  commandFailure,
  commandOutput,
  onPlan,
  liveEnvironment = [],
  resourceChanges = [],
  refreshChanges = [],
}: {
  appCreated?: boolean
  setupStatus?: string
  lockAvailable?: boolean
  releaseError?: Error
  appResponse?: unknown
  revisionResponse?: unknown
  httpStatuses?: number[]
  healthStatus?: number
  healthBody?: string | null
  authenticationStatus?: number
  authenticationBody?: unknown
  authenticationConfigured?: boolean
  commandFailure?: { args: string[]; error: Error; occurrence?: number }
  commandOutput?: { args: string[]; stdout: string }
  onPlan?: (path: string) => void
  // The running Hub container's settings.
  liveEnvironment?: { name: string; value: string }[]
  resourceChanges?: unknown[]
  refreshChanges?: unknown[]
} = {}) {
  const installation = {
    name: "test-hub",
    owner: "test-team",
    subscription_id: "test-subscription",
    resource_group: "test-hub",
    app_name: "test-hub",
    setup_job_name: "test-setup",
    storage_account: "testhub",
    release_container: "releases",
    release_blob: "deployment.lock",
    app_created: appCreated,
    url: "https://hub.example.com",
  }
  const events: string[][] = []
  const httpRequests: { url: string; init?: RequestInit }[] = []
  const commandOptions: childProcess.ExecFileSyncOptions[] = []
  const replicaReads = new Map<string, number>()
  let matchingCommands = 0
  let targeted = false
  let refreshing = false
  function execute(
    file: string,
    args: readonly string[],
    options: childProcess.ExecFileSyncOptions,
  ) {
    const command: string[] = [file, ...args]
    events.push(command)
    commandOptions.push(options)
    if (commandFailure?.args.every((argument, index) => args[index] === argument)) {
      matchingCommands += 1
      if (matchingCommands === (commandFailure.occurrence ?? 1)) throw commandFailure.error
    }
    if (file === "az" && commandOutput?.args.every((argument, index) => args[index] === argument))
      return commandOutput.stdout
    if (file === "terraform") {
      switch (args[1]) {
        case "output":
          return JSON.stringify(installation)
        case "state":
          return appCreated ? "azurerm_container_app.hub[0]" : ""
        case "plan":
          targeted = args.some((argument: string) => argument.startsWith("-target="))
          refreshing = args.includes("-refresh-only")
          onPlan?.(args.find((argument) => argument.startsWith("-out="))!.slice(5))
          return ""
        case "show":
          return JSON.stringify({
            variables: {
              name: { value: installation.name },
              subscription_id: { value: installation.subscription_id },
              ...(authenticationConfigured
                ? {
                    github_client_id: { value: "synthetic-client" },
                    runtime_secret_references: {
                      value: { GITHUB_CLIENT_SECRET: { secret_id: "synthetic-reference" } },
                    },
                  }
                : {}),
            },
            resource_changes: refreshing ? refreshChanges : resourceChanges,
          })
        case "apply":
          if (!targeted) installation.app_created = true
          return ""
        case "init":
          return ""
        default:
          throw new Error(`Unexpected Terraform command: ${command.join(" ")}`)
      }
    }
    if (file !== "az") throw new Error(`Unexpected executable: ${file}`)
    const operation = args.slice(0, 3).join(" ")
    if (args.slice(0, 2).join(" ") === "account show") {
      return JSON.stringify({ id: installation.subscription_id })
    }
    if (args.slice(0, 2).join(" ") === "group show") {
      return JSON.stringify({
        tags: {
          application: "replica-hub",
          managed_by: "terraform",
          installation: installation.name,
          owner: installation.owner,
        },
      })
    }
    switch (operation) {
      case "storage blob lease":
        if (args.includes("acquire")) {
          if (!lockAvailable) throw new Error("Release lease is already held")
          return JSON.stringify("lease-id")
        }
        if (args.includes("release") && releaseError) throw releaseError
        return ""
      case "containerapp revision list": {
        const revisions = [
          { name: "old-active", properties: { active: true } },
          { name: "old-terminating", properties: { active: false } },
        ]
        return JSON.stringify(
          args.includes("--all")
            ? revisions
            : revisions.filter((revision) => revision.properties.active),
        )
      }
      case "containerapp replica list": {
        const revision = args[args.indexOf("--revision") + 1]
        const reads = (replicaReads.get(revision) ?? 0) + 1
        replicaReads.set(revision, reads)
        return JSON.stringify(reads === 1 ? [{ name: `${revision}-replica` }] : [])
      }
      case "containerapp job execution":
        return JSON.stringify(args.includes("list") ? [] : { properties: { status: setupStatus } })
      case "containerapp job start":
        return JSON.stringify({ name: "setup-execution" })
      case "containerapp revision deactivate":
      case "containerapp revision activate":
        return ""
      case "containerapp revision show":
        return JSON.stringify(revisionResponse)
      default:
        if (args.slice(0, 2).join(" ") === "containerapp show") {
          if (args[args.indexOf("--query") + 1]?.endsWith(".env"))
            return JSON.stringify(liveEnvironment)
          return JSON.stringify(appResponse)
        }
        throw new Error(`Unexpected Azure command: ${command.join(" ")}`)
    }
  }
  mock.method(childProcess, "execFileSync", execute)
  mock.method(timers, "setTimeout", async () => undefined)
  let readinessRequests = 0
  mock.method(
    globalThis,
    "fetch",
    async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      httpRequests.push({ url: String(url), init })
      events.push(["HTTPS", String(url)])
      if (String(url).endsWith("/api/health"))
        return new Response(healthBody, { status: healthStatus })
      if (String(url).endsWith("/api/auth/providers")) {
        if (typeof authenticationBody === "string")
          return new Response(authenticationBody, {
            status: authenticationStatus,
            headers: { "content-type": "application/json" },
          })
        return Response.json(authenticationBody, { status: authenticationStatus })
      }
      const status = httpStatuses[Math.min(readinessRequests, httpStatuses.length - 1)]
      readinessRequests += 1
      return new Response(null, { status })
    },
  )
  const args = [
    "release",
    "--subscription",
    installation.subscription_id,
    "--backend",
    "backend.hcl",
    "--variables",
    "installation.tfvars",
    "--image",
    deploymentImage,
    "--accept-maintenance",
  ]
  return { args, events, httpRequests, replicaReads, commandOptions }
}

describe("deployHub()", () => {
  const lockError = (details: string) =>
    Object.assign(new Error("synthetic child failure"), {
      status: 1,
      stderr: `\u2577\n\u2502 Error: Error acquiring the state lock\n\u2502 \n\u2502 Error message: ${details}\n\u2575\n`,
    })

  it("runs a Terraform apply again when state storage reset its lock request, then completes the release", async () => {
    const { args, events } = installationScenario({
      commandFailure: {
        args: [`-chdir=${terraformRoot}`, "apply"],
        error: lockError(
          '2 errors occurred:\n\t* Put "https://state.blob.core.windows.net/terraform/app.tfstate?comp=lease": HTTP response was nil; connection may have been reset\n\t* blob metadata "terraformlockid" was empty',
        ),
      },
    })
    const warnings: unknown[][] = []
    mock.method(console, "warn", (...args: unknown[]) => warnings.push(args))
    mock.method(console, "error", () => undefined)
    const completion = mock.method(console, "log", () => undefined)

    await deployHub(args)

    const applies = events.filter((event) => event[0] === "terraform" && event[2] === "apply")
    assert.equal(applies.length, 4)
    assert.deepEqual(applies[0], applies[1])
    const [first, second] = events.flatMap((event, index) =>
      event[0] === "terraform" && event[2] === "apply" ? [index] : [],
    )
    assert.ok(
      events
        .slice(first, second)
        .some((event) => event.slice(1, 5).join(" ") === "storage blob lease renew"),
    )
    assert.ok(!events.flat().includes("-lock=false"))
    assert.match(String(warnings[0]), /could not take the state lock.*retry 1 of 3/)
    assert.equal(completion.mock.callCount(), 1)
  })

  const dropped = (message: string) =>
    Object.assign(new Error(message), {
      status: 1,
      stderr:
        "ERROR: ('Connection aborted.', RemoteDisconnected('Remote end closed connection without response'))\nTraceback (most recent call last):\n  File \"/opt/az/lib/http/client.py\", line 403, in _read_status\n",
    })

  it("retries a read of the Hub app after the connection closed without a response", async () => {
    const { args, events } = installationScenario({
      commandFailure: { args: ["containerapp", "show"], error: dropped("synthetic dropped read") },
    })
    const warnings: unknown[][] = []
    mock.method(console, "warn", (...args: unknown[]) => warnings.push(args))
    const completion = mock.method(console, "log", () => undefined)

    await deployHub(args, { retryDelays: [0] })

    assert.equal(completion.mock.callCount(), 1)
    assert.match(
      String(warnings[0]),
      /Inspect the deployed Hub app hit a transient network error.*retry 1 of 1/,
    )
    assert.ok(!inspect(warnings).includes("test-hub"))
    assert.ok(
      events.filter((event) => event.slice(0, 3).join(" ") === "az containerapp show").length >= 2,
    )
  })

  it("does not retry a denied read or a job start", async () => {
    for (const [failing, error] of [
      [
        ["containerapp", "show"],
        Object.assign(new Error("denied"), {
          status: 1,
          stderr:
            "ERROR: (AuthorizationFailed) The client does not have authorization. Connection aborted.",
        }),
      ],
      [["containerapp", "job", "start"], dropped("synthetic dropped start")],
    ] as const) {
      const { args, events } = installationScenario({
        commandFailure: { args: [...failing], error },
      })
      mock.method(console, "error", () => undefined)

      await assert.rejects(deployHub(args, { retryDelays: [0] }), /Azure command failed/)

      const matching = events.filter((event) =>
        failing.every((word, index) => event[index + 1] === word),
      )
      assert.equal(matching.length, 1)
      mock.restoreAll()
    }
  })

  it("releases only its own state lock when the connection reset after a plan finished, then plans again", async () => {
    const lockId = "6b2c1e4f-2a3b-4c5d-8e9f-0a1b2c3d4e5f"
    const { args, events } = installationScenario({
      commandFailure: {
        args: [`-chdir=${terraformRoot}`, "plan"],
        error: Object.assign(new Error("synthetic unlock failure"), {
          status: 1,
          stderr: `Error: Error releasing the state lock\n\nError message: Delete "https://state.blob.core.windows.net/terraform/hub/app.tfstate?comp=lease": HTTP response was nil; connection may have been reset\nLock Info:\n  ID:        ${lockId}\n  Operation: OperationTypePlan\n`,
        }),
      },
    })
    const backend = resolve(fixtureDirectory, "backend.hcl")
    writeFileSync(
      backend,
      'storage_account_name = "replicastate1a2b"\ncontainer_name = "terraform"\nkey = "hub/app.tfstate"\n',
    )
    args[args.indexOf("--backend") + 1] = backend
    mock.method(console, "warn", () => undefined)
    const completion = mock.method(console, "log", () => undefined)

    await deployHub(args, { retryDelays: [0] })

    const release = events.find((event) => event.includes(lockId))!
    assert.deepEqual(release.slice(0, 5), ["az", "storage", "blob", "lease", "release"])
    assert.equal(release[release.indexOf("--blob-name") + 1], "hub/app.tfstate")
    assert.equal(release[release.indexOf("--subscription") + 1], "test-subscription")
    const released = events.indexOf(release)
    assert.equal(events[released + 1]?.slice(1, 5).join(" "), "storage blob lease renew")
    assert.equal(
      events.filter((event) => event[0] === "terraform" && event[2] === "plan").length,
      4,
    )
    assert.equal(completion.mock.callCount(), 1)
  })

  it("does not rerun Terraform for a lock held by another run and explains how to restore the stopped Hub", async () => {
    const { args, events } = installationScenario({
      commandFailure: {
        args: [`-chdir=${terraformRoot}`, "apply"],
        error: lockError(
          "state blob is already locked\nLock Info:\n  ID: 1\n  Operation: OperationTypeApply",
        ),
        occurrence: 2,
      },
    })
    const output: unknown[][] = []
    mock.method(console, "error", (...args: unknown[]) => output.push(args))

    await assert.rejects(deployHub(args), /Terraform command failed/)

    assert.equal(
      events.filter((event) => event[0] === "terraform" && event[2] === "apply").length,
      2,
    )
    const rendered = inspect(output)
    assert.match(rendered, /Hub is stopped.*Database setup did not start.*safe to reactivate/s)
    assert.ok(!rendered.includes("test-hub"))
  })

  it("does not recommend reactivating an older revision once rollout has started", async () => {
    const { args } = installationScenario({ healthStatus: 500 })
    const output: unknown[][] = []
    mock.method(console, "error", (...args: unknown[]) => output.push(args))

    await assert.rejects(deployHub(args), /post-deployment check/)

    const rendered = inspect(output)
    assert.match(rendered, /new revision may already be running/)
    assert.ok(!/safe to reactivate|Hub is stopped/.test(rendered))
  })

  it("warns that migrations may have run when the release stops after database setup starts", async () => {
    const { args } = installationScenario({ setupStatus: "Failed" })
    const output: unknown[][] = []
    mock.method(console, "error", (...args: unknown[]) => output.push(args))

    await assert.rejects(deployHub(args), /Setup failed/)

    assert.match(
      inspect(output),
      /Hub is stopped.*Database setup started.*Confirm the setup execution has ended.*only if its image works with the current schema/s,
    )
  })

  for (const dataDirectory of ["relative", "absolute", "empty", "unset"]) {
    it(`keeps sensitive plans in Terraform's data directory when TF_DATA_DIR is ${dataDirectory}`, async () => {
      if (dataDirectory === "relative")
        process.env.TF_DATA_DIR = `${basename(fixtureDirectory)}/relative`
      else if (dataDirectory === "empty") process.env.TF_DATA_DIR = ""
      else if (dataDirectory === "unset") delete process.env.TF_DATA_DIR
      const expectedDirectory =
        dataDirectory === "relative"
          ? resolve(fixtureDirectory, "relative")
          : dataDirectory === "absolute"
            ? resolve(fixtureDirectory, "terraform")
            : resolve(terraformRoot, ".terraform")
      const directoryExisted = existsSync(expectedDirectory)
      const planFiles: { path: string; directoryMode: number; fileMode: number }[] = []
      const { args, events } = installationScenario({
        onPlan(path) {
          writeFileSync(path, "synthetic-sensitive-plan")
          planFiles.push({
            path,
            directoryMode: statSync(dirname(path)).mode & 0o777,
            fileMode: statSync(path).mode & 0o777,
          })
        },
      })
      process.umask(0o022)

      await deployHub(args)

      assert.equal(process.umask(), 0o022)
      assert.equal(planFiles.length, 3)
      for (const { path, directoryMode, fileMode } of planFiles) {
        assert.equal(dirname(path), expectedDirectory)
        if (!directoryExisted) assert.equal(directoryMode, 0o700)
        assert.equal(fileMode, 0o600)
        assert.equal(existsSync(path), false)
      }
      assert.ok(
        events
          .filter((event) => event[0] === "terraform")
          .every((event) => event[1] === `-chdir=${terraformRoot}`),
      )
    })
  }

  it("deletes a sensitive saved plan and restores the umask after plan inspection fails", async () => {
    let planPath: string | undefined
    const { args } = installationScenario({
      onPlan(path) {
        planPath = path
        writeFileSync(path, "synthetic-sensitive-plan")
      },
      commandFailure: {
        args: [`-chdir=${terraformRoot}`, "show"],
        error: new Error("Synthetic plan inspection failure"),
      },
    })
    mock.method(console, "error", () => undefined)
    process.umask(0o022)

    await assert.rejects(deployHub(args), /Terraform command failed/)

    assert.ok(planPath)
    assert.equal(existsSync(planPath), false)
    assert.equal(process.umask(), 0o022)
  })

  it("drains all old revisions and completes setup before rollout, readiness, and lease release", async () => {
    const { args, events, httpRequests, replicaReads, commandOptions } = installationScenario()
    const output: unknown[][] = []
    mock.method(console, "error", (...args: unknown[]) => output.push(args))
    const completion = mock.method(console, "log", () => events.push(["complete"]))

    await deployHub(args)

    const setup = events.findIndex(
      (event) => event.slice(0, 4).join(" ") === "az containerapp job start",
    )
    const drained = events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => event.slice(0, 4).join(" ") === "az containerapp replica list")
    const deactivate = events.findIndex(
      (event) => event.includes("deactivate") && event.includes("old-active"),
    )
    assert.ok(deactivate >= 0)
    assert.ok(deactivate < drained[0].index)
    const terraformSteps = events.filter(
      (event) => event[0] === "terraform" && ["plan", "apply"].includes(event[2]),
    )
    const [refresh, refreshed, targeted, setupApplied] = terraformSteps.map((event) =>
      events.indexOf(event),
    )
    assert.ok(events[refresh].includes("-refresh-only"))
    assert.equal(events[refreshed][2], "apply")
    assert.ok(events[targeted].includes("-target=azurerm_container_app_job.setup"))
    assert.ok(refreshed < targeted && targeted < deactivate)
    assert.equal(events[setupApplied][2], "apply")
    assert.ok(setupApplied > drained.at(-1)!.index)
    assert.equal(replicaReads.get("old-active"), 2)
    assert.equal(replicaReads.get("old-terminating"), 2)
    assert.ok(Math.max(...drained.map(({ index }) => index)) < setup)
    const setupSucceeded = events.findIndex(
      (event) => event.slice(0, 5).join(" ") === "az containerapp job execution show",
    )
    const rollout = events.findIndex(
      (event) =>
        event[0] === "terraform" &&
        event[2] === "plan" &&
        event.includes("-var=deploy_hub=true") &&
        !event.includes("-refresh-only") &&
        !event.some((argument) => argument.startsWith("-target=")),
    )
    assert.ok(setupSucceeded > setup)
    assert.ok(rollout > setupSucceeded)
    const releasePlans = events.filter((event) => event[0] === "terraform" && event[2] === "plan")
    assert.ok(
      releasePlans.every((event) =>
        event.includes("-var=reuse_existing_postgres_admin_password=true"),
      ),
    )
    const rolloutApplied = events.findIndex(
      (event, index) => index > rollout && event[0] === "terraform" && event[2] === "apply",
    )
    assert.ok(rolloutApplied > rollout)
    const inspected = events.findIndex(
      (event) => event.slice(0, 4).join(" ") === "az containerapp revision show",
    )
    assert.ok(inspected > rolloutApplied)
    assert.equal(events[inspected][events[inspected].indexOf("--revision") + 1], "test-hub--latest")
    assert.ok(!events.some((event) => event.includes("activate")))
    const ready = events.findIndex((event) => event[0] === "HTTPS")
    const release = events.findIndex(
      (event) => event.slice(0, 5).join(" ") === "az storage blob lease release",
    )
    assert.deepEqual(events[ready], ["HTTPS", "https://hub.example.com/api/ready"])
    assert.ok(ready > inspected)
    assert.ok(
      events.some(
        (event, index) =>
          index > inspected &&
          index < ready &&
          event.slice(0, 3).join(" ") === "az containerapp show",
      ),
    )
    const health = events.findIndex(
      (event) => event[0] === "HTTPS" && event[1].endsWith("/api/health"),
    )
    const providers = events.findIndex(
      (event) => event[0] === "HTTPS" && event[1].endsWith("/api/auth/providers"),
    )
    assert.ok(health > ready)
    assert.ok(providers > health)
    for (const request of httpRequests.filter(({ url }) =>
      ["/api/health", "/api/auth/providers"].some((path) => url.endsWith(path)),
    )) {
      assert.equal(request.init?.method ?? "GET", "GET")
      assert.equal(request.init?.headers, undefined)
    }
    assert.ok(release > ready)
    assert.equal(completion.mock.callCount(), 1)
    assert.ok(events.findIndex((event) => event[0] === "complete") > release)
    assert.doesNotMatch(JSON.stringify(output), /lease is retained/)
    assert.ok(
      commandOptions.every(
        ({ stdio }) =>
          stdio === "pipe" || (Array.isArray(stdio) && stdio[1] === "pipe" && stdio[2] === "pipe"),
      ),
    )
  })

  it("leaves Hub stopped and retains its lease when setup fails", async () => {
    const { args, events } = installationScenario({ setupStatus: "Failed" })

    await assert.rejects(deployHub(args), /Setup failed/)

    assert.ok(events.some((event) => event.includes("deactivate")))
    const plans = events.filter((event) => event[0] === "terraform" && event[2] === "plan")
    assert.equal(plans.length, 2)
    assert.ok(plans[0].includes("-refresh-only"))
    assert.ok(plans[1].includes("-target=azurerm_container_app_job.setup"))
    assert.ok(!events.some((event) => event.includes("activate")))
    assert.ok(!events.some((event) => event.includes("release")))
    assert.ok(!events.some((event) => event[0] === "HTTPS"))
  })

  it("completes the first release when provider discovery returns 404", async () => {
    const { args, events } = installationScenario({
      appCreated: false,
      httpStatuses: [503, 200],
      authenticationStatus: 404,
      authenticationBody: "synthetic-private-provider-response",
    })
    mock.method(console, "warn", () => undefined)

    await deployHub(args)

    assert.ok(!events.some((event) => event.includes("deactivate")))
    const plans = events.filter((event) => event[0] === "terraform" && event[2] === "plan")
    assert.equal(plans.length, 3)
    assert.ok(plans[0].includes("-refresh-only"))
    assert.ok(plans.slice(0, 2).every((plan) => plan.includes("-var=deploy_hub=false")))
    assert.ok(plans[1].includes("-target=azurerm_container_app_job.setup"))
    assert.ok(plans[2].includes("-var=deploy_hub=true"))
    const setup = events.findIndex(
      (event) => event.slice(0, 4).join(" ") === "az containerapp job start",
    )
    assert.ok(setup > events.indexOf(plans[1]))
    assert.ok(events.indexOf(plans[2]) > setup)
    const inspected = events.filter(
      (event) => event.slice(0, 4).join(" ") === "az containerapp revision show",
    )
    assert.equal(inspected.length, 1)
    assert.equal(inspected[0][inspected[0].indexOf("--revision") + 1], "test-hub--latest")
    assert.ok(!events.some((event) => event.includes("activate")))
    const ready = events.findIndex(
      (event) => event[0] === "HTTPS" && event[1].endsWith("/api/ready"),
    )
    const readinessRequests = events.filter(
      (event) => event[0] === "HTTPS" && event[1].endsWith("/api/ready"),
    )
    const release = events.findIndex(
      (event) => event.slice(0, 5).join(" ") === "az storage blob lease release",
    )
    assert.ok(ready > events.indexOf(inspected[0]))
    assert.equal(readinessRequests.length, 2)
    assert.ok(
      release >
        events.findIndex(
          (event) => event[0] === "HTTPS" && event[1].endsWith("/api/auth/providers"),
        ),
    )
  })

  it("activates an inactive latest revision only after successful setup and the full rollout apply", async () => {
    const { args, events } = installationScenario({
      revisionResponse: {
        name: "test-hub--latest",
        properties: {
          active: false,
          template: { containers: [{ image: deploymentImage }] },
        },
      },
    })

    await deployHub(args)

    const setupSucceeded = events.findIndex(
      (event) => event.slice(0, 5).join(" ") === "az containerapp job execution show",
    )
    const rollout = events.findIndex(
      (event) =>
        event[0] === "terraform" &&
        event[2] === "plan" &&
        !event.includes("-refresh-only") &&
        !event.some((argument) => argument.startsWith("-target=")),
    )
    const applied = events.findIndex(
      (event, index) => index > rollout && event[0] === "terraform" && event[2] === "apply",
    )
    const inspections = events.filter(
      (event) => event.slice(0, 4).join(" ") === "az containerapp revision show",
    )
    const activations = events.filter(
      (event) => event.slice(0, 4).join(" ") === "az containerapp revision activate",
    )
    assert.equal(inspections.length, 1)
    assert.equal(activations.length, 1)
    for (const event of [...inspections, ...activations]) {
      assert.equal(event[event.indexOf("--revision") + 1], "test-hub--latest")
    }
    assert.ok(setupSucceeded >= 0)
    assert.ok(rollout > setupSucceeded)
    assert.ok(applied > rollout)
    assert.ok(events.indexOf(inspections[0]) > applied)
    assert.ok(events.indexOf(activations[0]) > events.indexOf(inspections[0]))
    const ready = events.findIndex((event) => event[0] === "HTTPS")
    const released = events.findIndex(
      (event) => event.slice(0, 5).join(" ") === "az storage blob lease release",
    )
    assert.ok(ready > events.indexOf(activations[0]))
    assert.ok(released > ready)
  })

  for (const { name, scenario, inspectRevision } of [
    {
      name: "missing latest revision name",
      scenario: { appResponse: { properties: {} } },
      inspectRevision: false,
    },
    {
      name: "non-string latest revision name",
      scenario: {
        appResponse: { properties: { latestRevisionName: 17, latestReadyRevisionName: 17 } },
      },
      inspectRevision: false,
    },
    {
      name: "empty latest revision name",
      scenario: {
        appResponse: { properties: { latestRevisionName: "", latestReadyRevisionName: "" } },
      },
      inspectRevision: false,
    },
    {
      name: "whitespace-only latest revision name",
      scenario: {
        appResponse: { properties: { latestRevisionName: " ", latestReadyRevisionName: " " } },
        revisionResponse: { name: " ", properties: { active: false } },
      },
      inspectRevision: false,
    },
    {
      name: "latest revision name containing whitespace",
      scenario: {
        appResponse: {
          properties: {
            latestRevisionName: "test-hub--latest\nprivate-value",
            latestReadyRevisionName: "test-hub--latest\nprivate-value",
          },
        },
        revisionResponse: {
          name: "test-hub--latest\nprivate-value",
          properties: { active: false },
        },
      },
      inspectRevision: false,
    },
    {
      name: "mismatched inactive revision response",
      scenario: { revisionResponse: { name: "old-active", properties: { active: false } } },
      inspectRevision: true,
    },
    {
      name: "missing activation state",
      scenario: { revisionResponse: { name: "test-hub--latest", properties: {} } },
      inspectRevision: true,
    },
    {
      name: "non-boolean activation state",
      scenario: {
        revisionResponse: { name: "test-hub--latest", properties: { active: "false" } },
      },
      inspectRevision: true,
    },
    {
      name: "absent revision response",
      scenario: { revisionResponse: null },
      inspectRevision: true,
    },
  ]) {
    it(`retains the lease without activation or readiness when Azure returns ${name}`, async () => {
      const { args, events } = installationScenario(scenario)
      const output: unknown[][] = []
      mock.method(console, "error", (...args: unknown[]) => output.push(args))
      const completion = mock.method(console, "log", (...args: unknown[]) => output.push(args))

      await assert.rejects(deployHub(args), (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.equal(error.cause, undefined)
        const rendered = inspect([error, output], { depth: 10, showHidden: true })
        assert.ok(!rendered.includes("test-hub"))
        assert.ok(!rendered.includes("private-value"))
        return true
      })

      const revisionInspections = events.filter(
        (event) => event.slice(0, 4).join(" ") === "az containerapp revision show",
      )
      assert.equal(revisionInspections.length, inspectRevision ? 1 : 0)
      assert.ok(!events.some((event) => event.includes("activate")))
      assert.ok(!events.some((event) => event[0] === "HTTPS"))
      assert.ok(!events.some((event) => event.includes("release")))
      assert.match(JSON.stringify(output), /lease is retained/)
      assert.equal(completion.mock.callCount(), 0)
    })
  }

  for (const failure of [
    { name: "revision inspection", args: ["containerapp", "revision", "show"], active: true },
    { name: "revision activation", args: ["containerapp", "revision", "activate"], active: false },
    {
      name: "Azure readiness inspection of an active revision",
      args: ["containerapp", "show"],
      occurrence: 2,
      active: true,
    },
  ]) {
    it(`reports safe operation and status and stops after a genuine ${failure.name} failure`, async () => {
      const privateOutput = "synthetic-private-child-output"
      const childError = Object.assign(new Error(privateOutput), {
        status: 17,
        stdout: Buffer.from(privateOutput),
        stderr: Buffer.from(privateOutput),
        cause: new Error(privateOutput),
      })
      const { args, events } = installationScenario({
        revisionResponse: {
          name: "test-hub--latest",
          properties: {
            active: failure.active,
            template: { containers: [{ image: deploymentImage }] },
          },
        },
        commandFailure: { ...failure, error: childError },
      })
      const output: unknown[][] = []
      mock.method(console, "error", (...args: unknown[]) => output.push(args))
      const completion = mock.method(console, "log", (...args: unknown[]) => output.push(args))

      await assert.rejects(deployHub(args), (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.ok(error.message.includes(describeCommand("az", failure.args).label))
        assert.match(error.message, /\bexit(?:ed with)?(?: code| status)?[: ]+17\b/i)
        assert.equal(error.cause, undefined)
        const rendered = inspect([error, output], { depth: 10, showHidden: true })
        for (const value of [
          privateOutput,
          "lease-id",
          "test-subscription",
          "test-hub",
          "hub.example.com",
        ]) {
          assert.ok(!rendered.includes(value))
        }
        return true
      })

      assert.ok(
        events.some((event) => event.slice(0, 5).join(" ") === "az storage blob lease acquire"),
      )
      assert.equal(
        events.filter((event) => event.slice(0, 4).join(" ") === "az containerapp job start")
          .length,
        1,
      )
      assert.equal(
        events.filter((event) => event[0] === "terraform" && event[2] === "apply").length,
        3,
      )
      assert.equal(
        events.filter((event) =>
          failure.args.every((argument, index) => event[index + 1] === argument),
        ).length,
        failure.occurrence ?? 1,
      )
      assert.equal(
        events.filter((event) => event.includes("activate")).length,
        failure.active ? 0 : 1,
      )
      assert.ok(!events.some((event) => event[0] === "HTTPS"))
      assert.ok(!events.some((event) => event.includes("release")))
      assert.match(JSON.stringify(output), /lease is retained/)
      assert.equal(completion.mock.callCount(), 0)
    })
  }

  describe("with settings copied from the running Hub", () => {
    const copied = {
      HUB_PUBLIC_SHARE_ENABLED: "true",
      HUB_PUBLIC_SHARE_ORIGIN: "https://share.example.net",
    }
    function keptRelease(live: Record<string, string>) {
      const scenario = installationScenario({
        liveEnvironment: Object.entries(live).map(([name, value]) => ({ name, value })),
      })
      const variables = resolve(fixtureDirectory, "installation.tfvars.json")
      writeFileSync(
        variables,
        JSON.stringify({
          runtime_environment_variables: { HUB_TRUSTED_PROXY_HOPS: "1", ...copied },
        }),
      )
      const args = [...scenario.args, "--keep-live-prefix", "HUB_PUBLIC_SHARE_"]
      args[args.indexOf("--variables") + 1] = variables
      return { ...scenario, args }
    }
    const liveRead = (event: string[]) =>
      event.slice(0, 3).join(" ") === "az containerapp show" && event.includes("--query")

    it("stops before Hub when setup changed a copied setting under the release lease", async () => {
      const { args, events } = keptRelease({
        ...copied,
        HUB_PUBLIC_SHARE_ENABLED: "false",
        HUB_TRUSTED_PROXY_HOPS: "1",
      })

      await assert.rejects(
        deployHub(args),
        /HUB_PUBLIC_SHARE_ settings changed after this release copied them/,
      )

      const acquire = events.findIndex(
        (event) => event.slice(0, 5).join(" ") === "az storage blob lease acquire",
      )
      const read = events.findIndex(liveRead)
      const release = events.findIndex(
        (event) => event.slice(0, 5).join(" ") === "az storage blob lease release",
      )
      assert.ok(acquire >= 0 && acquire < read && read < release)
      assert.ok(!events.some((event) => event.includes("deactivate")))
      assert.ok(
        !events.some((event) => event.slice(0, 4).join(" ") === "az containerapp job start"),
      )
      assert.ok(!events.some((event) => event[0] === "terraform" && event[2] === "apply"))
    })

    it("releases normally when only settings outside the copied prefix changed", async () => {
      const { args, events } = keptRelease({ ...copied, HUB_TRUSTED_PROXY_HOPS: "2" })
      const completion = mock.method(console, "log", () => undefined)

      await deployHub(args)

      const read = events.findIndex(liveRead)
      const deactivate = events.findIndex((event) => event.includes("deactivate"))
      assert.ok(read >= 0 && read < deactivate)
      assert.equal(completion.mock.callCount(), 1)
    })

    it("rejects a kept prefix that does not name Hub settings before running commands", async () => {
      const { args, events } = keptRelease(copied)

      await assert.rejects(
        deployHub([...args, "--keep-live-prefix", "PUBLIC_SHARE_"]),
        /--keep-live-prefix/,
      )
      assert.deepEqual(events, [])
    })
  })

  for (const { name, scenario, error } of [
    {
      name: "would change resources",
      scenario: {
        refreshChanges: [
          { address: "azurerm_container_app.hub[0]", change: { actions: ["update"] } },
        ],
      },
      error: /state refresh would change resources/,
    },
    {
      name: "fails",
      scenario: {
        commandFailure: {
          args: [`-chdir=${terraformRoot}`, "plan"],
          error: new Error("Synthetic refresh failure"),
        },
      },
      error: /Terraform command failed/,
    },
  ]) {
    it(`keeps Hub serving without applying when the state refresh ${name}`, async () => {
      const { args, events } = installationScenario(scenario)
      const output: unknown[][] = []
      mock.method(console, "error", (...args: unknown[]) => output.push(args))

      await assert.rejects(deployHub(args), error)

      const plans = events.filter((event) => event[0] === "terraform" && event[2] === "plan")
      assert.equal(plans.length, 1)
      assert.ok(plans[0].includes("-refresh-only"))
      assert.ok(!events.some((event) => event[0] === "terraform" && event[2] === "apply"))
      assert.ok(!events.some((event) => event.includes("deactivate")))
      assert.doesNotMatch(
        inspect(output),
        /Hub is stopped|shutdown did not finish|new revision may already be running/,
      )
    })
  }

  it("does not stop Hub or run setup while another release holds the lease", async () => {
    const { args, events } = installationScenario({ lockAvailable: false })

    await assert.rejects(deployHub(args), /Azure command failed/)

    assert.ok(
      events.some((event) => event.slice(0, 5).join(" ") === "az storage blob lease acquire"),
    )
    assert.ok(!events.some((event) => event.includes("deactivate")))
    assert.ok(!events.some((event) => event.slice(0, 4).join(" ") === "az containerapp job start"))
    assert.ok(!events.some((event) => event[0] === "terraform" && event[2] === "apply"))
  })

  for (const response of [
    {
      name: "empty lease acquisition output",
      args: ["storage", "blob", "lease", "acquire"],
      stdout: "",
      retainsLease: false,
    },
    {
      name: "malformed job start output",
      args: ["containerapp", "job", "start"],
      stdout:
        'synthetic-private-output {"credential":"synthetic-private-credential","lease":"lease-id"}',
      retainsLease: true,
    },
  ]) {
    it(`rejects ${response.name} with a safe operation label and no deployment completion`, async () => {
      const { args, events } = installationScenario({ commandOutput: response })
      const output: unknown[][] = []
      mock.method(console, "error", (...args: unknown[]) => output.push(args))
      const completion = mock.method(console, "log", (...args: unknown[]) => output.push(args))

      await assert.rejects(deployHub(args), (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.ok(error.message.includes(describeCommand("az", response.args).label))
        assert.equal(error.cause, undefined)
        const rendered = inspect([error, output], { depth: 10, showHidden: true })
        for (const value of [
          "synthetic-private-output",
          "synthetic-private-credential",
          "lease-id",
          "test-subscription",
          "test-hub",
          "hub.example.com",
        ])
          assert.ok(!rendered.includes(value))
        return true
      })

      assert.ok(
        events.some((event) =>
          response.args.every((argument, index) => event[index + 1] === argument),
        ),
      )
      assert.equal(
        events.filter((event) => event.slice(0, 4).join(" ") === "az containerapp job start")
          .length,
        response.retainsLease ? 1 : 0,
      )
      assert.equal(
        events.filter((event) => event[0] === "terraform" && event[2] === "apply").length,
        response.retainsLease ? 2 : 0,
      )
      assert.equal(JSON.stringify(output).includes("lease is retained"), response.retainsLease)
      assert.ok(!events.some((event) => event.includes("activate")))
      assert.ok(!events.some((event) => event[0] === "HTTPS"))
      assert.ok(!events.some((event) => event.includes("release")))
      assert.equal(completion.mock.callCount(), 0)
    })
  }

  it("redacts child diagnostics and retains the lock warning when lease release fails", async () => {
    const leaseId = "lease-id"
    const privateOutput = `private-credential ${leaseId}`
    const releaseError = Object.assign(new Error(`az --lease-id ${privateOutput}`), {
      status: 23,
      stdout: Buffer.from(privateOutput),
      stderr: Buffer.from(privateOutput),
      cause: new Error(privateOutput),
    })
    const { args, events } = installationScenario({ releaseError })
    const output: unknown[][] = []
    mock.method(console, "error", (...args: unknown[]) => output.push(args))
    const completion = mock.method(console, "log", (...args: unknown[]) => output.push(args))

    await assert.rejects(deployHub(args), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.ok(
        error.message.includes(
          describeCommand("az", ["storage", "blob", "lease", "release"]).label,
        ),
      )
      assert.match(error.message, /\bexit(?:ed with)?(?: code| status)?[: ]+23\b/i)
      assert.equal(error.cause, undefined)
      const rendered = inspect([error, output], { depth: 10, showHidden: true })
      assert.ok(!rendered.includes(leaseId))
      assert.ok(!rendered.includes("private-credential"))
      return true
    })

    assert.ok(events.some((event) => event[0] === "HTTPS"))
    assert.ok(events.some((event) => event.includes("--lease-id") && event.includes(leaseId)))
    assert.match(JSON.stringify(output), /lease is retained/)
    assert.equal(completion.mock.callCount(), 0)
  })

  it("applies each release plan from its own file, made just before the apply", async () => {
    const { args, events } = installationScenario()
    mock.method(console, "log", () => undefined)

    await deployHub(args)

    const steps = events.filter(
      (event) => event[0] === "terraform" && ["plan", "apply"].includes(event[2]),
    )
    const planFiles = steps
      .filter((event) => event[2] === "plan")
      .map((event) => event.find((argument) => argument.startsWith("-out="))!.slice("-out=".length))
    assert.equal(new Set(planFiles).size, planFiles.length)
    for (const [index, step] of steps.entries())
      if (step[2] === "apply")
        assert.equal(
          step.at(-1),
          steps[index - 1].find((argument) => argument.startsWith("-out="))?.slice("-out=".length),
        )
  })

  it("rejects a release plan that removes a role assignment's access condition before applying or stopping Hub", async () => {
    const grant = {
      scope: "scope",
      principal_id: "principal",
      role_definition_name: "Storage Blob Data Contributor",
    }
    const { args, events } = installationScenario({
      resourceChanges: [
        {
          address: "azurerm_role_assignment.artifacts",
          type: "azurerm_role_assignment",
          change: {
            actions: ["update"],
            before: { ...grant, condition: "administrator condition", condition_version: "2.0" },
            after: { ...grant, condition: null, condition_version: null },
          },
        },
      ],
    })
    mock.method(console, "error", () => undefined)

    await assert.rejects(deployHub(args), /cannot change a role assignment's access condition/)

    const rejected = events.findLastIndex(
      (event) => event[0] === "terraform" && event[2] === "plan",
    )
    assert.ok(events[rejected].includes("-target=azurerm_container_app_job.setup"))
    assert.ok(
      !events.slice(rejected).some((event) => event[0] === "terraform" && event[2] === "apply"),
    )
    assert.ok(!events.some((event) => event.includes("deactivate")))
  })

  it("refuses bootstrap when Terraform state already contains resources", async () => {
    const { args, events } = installationScenario()
    args[0] = "bootstrap"

    await assert.rejects(deployHub(args), /Infrastructure already exists/)

    assert.ok(
      events.some(
        (event) => event[0] === "terraform" && event[2] === "state" && event[3] === "list",
      ),
    )
    assert.ok(!events.some((event) => event[0] === "terraform" && event[2] === "apply"))
  })

  it("does not grant bootstrap permission to reuse an existing PostgreSQL password", async () => {
    const { args, events } = installationScenario({ appCreated: false })
    args[0] = "bootstrap"

    await deployHub(args)

    const plans = events.filter((event) => event[0] === "terraform" && event[2] === "plan")
    assert.equal(plans.length, 1)
    assert.ok(!plans[0].includes("-var=reuse_existing_postgres_admin_password=true"))
  })

  it("does not grant password reuse permission before ownership verification succeeds", async () => {
    const { args, events } = installationScenario({
      commandFailure: {
        args: ["group", "show"],
        error: new Error("Synthetic ownership verification failure"),
      },
    })

    await assert.rejects(deployHub(args), /Azure command failed/)

    assert.ok(!events.some((event) => event[0] === "terraform" && event[2] === "plan"))
  })

  for (const { name, scenario } of [
    {
      name: "the released revision uses a different image digest",
      scenario: {
        revisionResponse: {
          name: "test-hub--latest",
          properties: {
            active: true,
            template: {
              containers: [
                {
                  image: `example.azurecr.io/hub@sha256:${"b".repeat(64)}`,
                },
              ],
            },
          },
        },
      },
    },
    {
      name: "provider discovery is not JSON",
      scenario: { authenticationBody: "not-json" },
    },
    {
      name: "provider discovery exposes an unsupported provider",
      scenario: { authenticationBody: { providers: ["github", "local"] } },
    },
  ]) {
    it(`retains the lease when ${name}`, async () => {
      const { args, events } = installationScenario(scenario)
      const output: unknown[][] = []
      mock.method(console, "error", (...args: unknown[]) => output.push(args))

      await assert.rejects(deployHub(args))

      assert.ok(!events.some((event) => event.includes("release")))
      assert.match(JSON.stringify(output), /lease is retained/)
    })
  }

  for (const { name, path, status, scenario } of [
    {
      name: "health check",
      path: "/api/health",
      status: 503,
      scenario: {
        healthStatus: 503,
        healthBody: "synthetic-private-health-response",
      },
    },
    {
      name: "provider discovery",
      path: "/api/auth/providers",
      status: 502,
      scenario: {
        authenticationStatus: 502,
        authenticationBody: "synthetic-private-provider-response",
      },
    },
    {
      name: "configured provider discovery",
      path: "/api/auth/providers",
      status: 404,
      scenario: {
        authenticationConfigured: true,
        authenticationStatus: 404,
        authenticationBody: "synthetic-private-provider-response",
      },
    },
  ]) {
    it(`reports the failed ${name} endpoint and status without its response body`, async () => {
      const { args, events } = installationScenario(scenario)
      const output: unknown[][] = []
      mock.method(console, "error", (...args: unknown[]) => output.push(args))

      await assert.rejects(deployHub(args), (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.match(error.message, new RegExp(`${path}.*HTTP ${status}`))
        assert.doesNotMatch(error.message, /synthetic-private/)
        return true
      })

      assert.ok(!events.some((event) => event.includes("release")))
      assert.match(JSON.stringify(output), /lease is retained/)
      assert.doesNotMatch(JSON.stringify(output), /synthetic-private/)
    })
  }

  it("rejects the removed destroy operation before running commands", async () => {
    const { args, events } = installationScenario()
    args[0] = "destroy"
    args.push("--confirm", "test-hub")

    await assert.rejects(deployHub(args))

    assert.deepEqual(events, [])
  })
})
