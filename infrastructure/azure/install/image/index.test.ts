import { randomUUID } from "node:crypto"
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { join, relative, resolve } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

import { CommandExecutionError } from "../../../installer/command/index.ts"
import type { InstallerUI, RunCommand } from "../../../installer/types.ts"
import type { AzureInstallation, Foundation } from "../types.ts"
import { createBuildSnapshot } from "../build-context/index.ts"
import { publishImage } from "./index.ts"

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

const foundation: Foundation = {
  vault_id: "/synthetic/vault",
  vault_url: "https://vault.example/",
  registry_id: "/synthetic/registry",
  registry_url: "registry.azurecr.io",
}
const digest = `sha256:${"b".repeat(64)}`
type Select = NonNullable<InstallerUI["select"]>

async function writeDigest(args: string[], value: string) {
  await writeFile(
    args[args.indexOf("--metadata-file") + 1]!,
    JSON.stringify({ "containerimage.digest": value }),
  )
}

async function buildFingerprint(parent: string) {
  const snapshot = await createBuildSnapshot(resolve(import.meta.dirname, "../../../.."), parent)
  try {
    return snapshot.fingerprint
  } finally {
    await snapshot.cleanup()
  }
}

async function scenario(build: (args: string[]) => Promise<string>) {
  const directory = resolve(`.replica-image-test-${randomUUID()}`)
  directories.push(directory)
  await mkdir(directory)
  const messages: string[] = []
  const run = vi.fn<RunCommand>(async (executable, args) => {
    if (executable === "git") return args[0] === "rev-parse" ? "a".repeat(40) : ""
    if (executable === "docker") return build(args)
    throw new Error(`Unexpected operation ${executable} ${args.join(" ")}`)
  })
  const azure = vi.fn<AzureInstallation["azure"]>(async () => "{}")
  const context: AzureInstallation = {
    directory,
    config: {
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
    },
    run,
    azure,
    env: {},
    ui: {
      status: (message) => messages.push(message),
      notice: (_level, message) => messages.push(message),
      confirm: vi.fn(async () => true),
      wait: vi.fn(async () => {
        throw new Error("Unexpected wait")
      }),
    },
  }
  return { context, run, azure, messages }
}

it.each([false, true])(
  "fails without a recovery menu or automatic retry with initial deployment approval %s",
  async (preapproved) => {
    const failure = new CommandExecutionError(
      "npm ci failed: ECONNRESET registry.npmjs.org",
      false,
      1,
    )
    const build = vi.fn(async () => {
      throw failure
    })
    const s = await scenario(build)
    if (preapproved)
      s.context.approval = {
        sourceRevision: "a".repeat(40),
        sourceStatus: "",
        sourceFingerprint: await buildFingerprint(s.context.directory),
      }
    s.context.saveNpmRegistry = vi.fn()
    s.context.ui.text = vi.fn()

    await expect(publishImage(s.context, foundation)).rejects.toBe(failure)

    expect(build).toHaveBeenCalledTimes(1)
    expect(s.context.ui.confirm).not.toHaveBeenCalled()
    expect(s.context.ui.text).not.toHaveBeenCalled()
    expect(s.context.saveNpmRegistry).not.toHaveBeenCalled()
    expect(s.context.config.npmRegistry).toBeUndefined()
    expect(await readdir(s.context.directory)).toEqual([])
  },
)

it.each(["persistence", "input"] as const)(
  "offers retry and exit but no proxy edit without %s capability",
  async (missing) => {
    const failure = new CommandExecutionError("npm ci failed: ECONNRESET", false, 1)
    const build = vi.fn(async () => {
      throw failure
    })
    const s = await scenario(build)
    if (missing === "persistence") s.context.ui.text = vi.fn()
    else s.context.saveNpmRegistry = vi.fn()
    s.context.ui.select = vi.fn<Select>(async (message, options) => {
      s.messages.push(message)
      expect(options.map(({ value }) => value)).toEqual(expect.arrayContaining(["retry", "exit"]))
      expect(options.map(({ value }) => value)).not.toContain("registry")
      return "exit"
    })

    await expect(publishImage(s.context, foundation)).rejects.toBe(failure)

    expect(build).toHaveBeenCalledTimes(1)
    expect(s.context.ui.confirm).not.toHaveBeenCalled()
    expect(s.context.config.npmRegistry).toBeUndefined()
    const guidance = s.messages.join("\n")
    expect(guidance).toContain("ECONNRESET")
    expect(guidance).toMatch(/proxy|registry/i)
    expect(guidance).toMatch(/not configured|no.*proxy|default|registry\.npmjs\.org/i)
    expect(guidance).toMatch(/host|local npm/i)
    expect(guidance).toMatch(/inherit/i)
  },
)

it("retries publication with fresh source approval, ACR login, metadata and tag, then returns only the new digest", async () => {
  const attempts: string[][] = []
  const s = await scenario(async (args) => {
    attempts.push(args)
    const snapshot = args.at(-1)!
    expect(relative(s.context.directory, snapshot)).not.toMatch(/^\.\./)
    expect(args).toContain("--file")
    expect(args[args.indexOf("--file") + 1]).toBe(join(snapshot, "hub/Dockerfile"))
    await expect(readFile(join(snapshot, "hub/Dockerfile"), "utf8")).resolves.toContain("COPY hub/")
    await expect(
      readFile(join(snapshot, "packages/learning/package.json"), "utf8"),
    ).resolves.toContain('"name"')
    if (attempts.length === 1) {
      await writeDigest(args, `sha256:${"a".repeat(64)}`)
      throw new CommandExecutionError("Image push failed", false, 1)
    }
    expect(notice.mock.lastCall).toEqual(["info", expect.stringContaining("Retrying image build")])
    await expect(
      readFile(attempts[0]![attempts[0]!.indexOf("--metadata-file") + 1]!, "utf8"),
    ).rejects.toMatchObject({ code: "ENOENT" })
    await writeDigest(args, digest)
    return ""
  })
  const notice = vi.fn(s.context.ui.notice)
  s.context.ui.notice = notice
  const run = s.context.run
  s.context.run = async (executable, args, options) => {
    const result = await run(executable, args, options)
    return executable === "git" && args[0] === "status" ? " M Dockerfile" : result
  }
  let recoveries = 0
  s.context.ui.select = vi.fn<Select>(async (_message, options) => {
    expect(options.map(({ value }) => value)).toContain("retry")
    return recoveries++ === 0 ? "retry" : "exit"
  })

  await expect(publishImage(s.context, foundation)).resolves.toBe(
    `${foundation.registry_url}/replica-hub@${digest}`,
  )

  expect(s.run.mock.calls.filter(([executable]) => executable === "git")).toHaveLength(4)
  expect(s.context.ui.confirm).toHaveBeenCalledTimes(2)
  expect(s.azure.mock.calls).toEqual([
    ["acr", "login", "--name", expect.any(String)],
    ["acr", "login", "--name", expect.any(String)],
  ])
  expect(attempts).toHaveLength(2)
  for (const flag of ["--metadata-file", "--tag"]) {
    expect(attempts[0]![attempts[0]!.indexOf(flag) + 1]).not.toBe(
      attempts[1]![attempts[1]!.indexOf(flag) + 1],
    )
  }
  expect(await readdir(s.context.directory)).toEqual([])
})

it.each(["missing", "mutable"] as const)(
  "rejects %s metadata on retry instead of reusing a failed attempt's digest",
  async (metadata) => {
    let attempts = 0
    const s = await scenario(async (args) => {
      attempts++
      if (attempts === 1) {
        await writeDigest(args, digest)
        throw new CommandExecutionError("Image push failed", false, 1)
      }
      if (metadata === "mutable") await writeDigest(args, "latest")
      return ""
    })
    s.context.ui.select = vi.fn(async () => (attempts === 1 ? "retry" : "exit"))

    await expect(publishImage(s.context, foundation)).rejects.toThrow()

    expect(attempts).toBe(2)
    expect(await readdir(s.context.directory)).toEqual([])
  },
)

it.each(["field", "text"] as const)(
  "saves a validated proxy through %s input before using it in a new build",
  async (input) => {
    const registry = "https://packages.example/npm/"
    let saved = false
    let attempts = 0
    const s = await scenario(async (args) => {
      attempts++
      if (attempts === 1) {
        expect(args).not.toContain("--build-arg")
        throw new CommandExecutionError("npm ci failed: ECONNRESET", false, 1)
      }
      expect(saved).toBe(true)
      expect(args).toContain(`NPM_REGISTRY=${registry}`)
      await writeDigest(args, digest)
      return ""
    })
    s.context.saveNpmRegistry = vi.fn(async (value) => {
      expect(value).toBe(registry)
      expect(s.context.config.npmRegistry).toBeUndefined()
      await Promise.resolve()
      saved = true
    })
    if (input === "field") {
      s.context.ui.field = vi.fn<NonNullable<InstallerUI["field"]>>(async (definition) => {
        expect(definition.id).toBe("npmRegistry")
        return "https://packages.example/npm"
      })
    } else {
      const answers = ["http://packages.example/npm", "https://packages.example/npm"]
      s.context.ui.text = vi.fn(async () => answers.shift()!)
    }
    let recoveries = 0
    s.context.ui.select = vi.fn<Select>(async (_message, options) => {
      expect(options.map(({ value }) => value)).toContain("registry")
      return recoveries++ === 0 ? "registry" : "exit"
    })

    await expect(publishImage(s.context, foundation)).resolves.toBe(
      `${foundation.registry_url}/replica-hub@${digest}`,
    )

    expect(s.context.saveNpmRegistry).toHaveBeenCalledExactlyOnceWith(registry)
    expect(s.context.config.npmRegistry).toBe(registry)
    expect(attempts).toBe(2)
    expect(await readdir(s.context.directory)).toEqual([])
  },
)

it("does not rebuild or change runtime configuration when the corrected proxy cannot be saved", async () => {
  const failure = new Error("Synthetic configuration save failure")
  const build = vi.fn(async () => {
    throw new CommandExecutionError("Image push failed", false, 1)
  })
  const s = await scenario(build)
  s.context.config.npmRegistry = "https://old-packages.example/npm/"
  s.context.saveNpmRegistry = vi.fn(async () => {
    throw failure
  })
  s.context.ui.text = vi.fn(async () => "https://new-packages.example/npm/")
  s.context.ui.select = vi.fn<Select>(async (_message, options) => {
    expect(options.map(({ value }) => value)).toContain("registry")
    return "registry"
  })

  await expect(publishImage(s.context, foundation)).rejects.toBe(failure)

  expect(build).toHaveBeenCalledTimes(1)
  expect(s.context.config.npmRegistry).toBe("https://old-packages.example/npm/")
  expect(await readdir(s.context.directory)).toEqual([])
})

it.each([
  { preapproved: false, choice: "retry" },
  { preapproved: true, choice: "retry" },
  { preapproved: true, choice: "registry" },
] as const)(
  "requires fresh dirty-source consent after $choice with initial deployment approval $preapproved",
  async ({ preapproved, choice }) => {
    const build = vi.fn(async () => {
      throw new CommandExecutionError("Image push failed", false, 1)
    })
    const s = await scenario(build)
    let sourceRevision = "a".repeat(40)
    let sourceStatus = " M hub/Dockerfile"
    if (preapproved)
      s.context.approval = {
        sourceRevision,
        sourceStatus,
        sourceFingerprint: await buildFingerprint(s.context.directory),
      }
    if (choice === "registry") {
      s.context.saveNpmRegistry = vi.fn()
      s.context.ui.text = vi.fn(async () => "https://packages.example/npm/")
    }
    const run = s.context.run
    s.context.run = async (executable, args, options) => {
      const result = await run(executable, args, options)
      if (executable !== "git") return result
      return args[0] === "status" ? sourceStatus : sourceRevision
    }
    s.context.ui.confirm = preapproved
      ? vi.fn(async () => false)
      : vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false)
    s.context.ui.select = vi.fn<Select>(async (_message, options) => {
      expect(build).toHaveBeenCalledOnce()
      expect(s.context.ui.confirm).toHaveBeenCalledTimes(preapproved ? 0 : 1)
      expect(options.map(({ value }) => value)).toContain(choice)
      sourceRevision = "c".repeat(40)
      sourceStatus = " M hub/server/index.ts"
      return choice
    })

    await expect(publishImage(s.context, foundation)).rejects.toThrow(
      preapproved ? /source revision|build contents changed/i : /cancel|approved source/i,
    )

    expect(build).toHaveBeenCalledTimes(1)
    expect(s.context.ui.confirm).toHaveBeenCalledTimes(preapproved ? 0 : 2)
    expect(s.context.ui.select).toHaveBeenCalledTimes(1)
    expect(s.azure).toHaveBeenCalledTimes(1)
    expect(s.run.mock.calls.filter(([executable]) => executable === "git")).toHaveLength(4)
    expect(await readdir(s.context.directory)).toEqual([])
  },
)

it.each(["revision", "working-tree status"] as const)(
  "stops before registry login or build when the %s changed after initial approval",
  async (changed) => {
    const build = vi.fn(async (args: string[]) => {
      await writeDigest(args, digest)
      return ""
    })
    const s = await scenario(build)
    const sourceRevision = "a".repeat(40)
    const sourceStatus = " M hub/Dockerfile"
    s.context.approval = {
      sourceRevision,
      sourceStatus,
      sourceFingerprint: await buildFingerprint(s.context.directory),
    }
    const run = s.context.run
    s.context.run = async (executable, args, options) => {
      const result = await run(executable, args, options)
      if (executable !== "git") return result
      if (args[0] === "rev-parse") return changed === "revision" ? "c".repeat(40) : sourceRevision
      return changed === "working-tree status" ? " M hub/server/index.ts" : sourceStatus
    }
    s.context.ui.select = vi.fn(async () => "exit")

    await expect(publishImage(s.context, foundation)).rejects.toMatchObject({ name: "AbortError" })

    expect(s.context.ui.confirm).not.toHaveBeenCalled()
    expect(s.context.ui.select).not.toHaveBeenCalled()
    expect(s.azure).not.toHaveBeenCalled()
    expect(build).not.toHaveBeenCalled()
    expect(await readdir(s.context.directory)).toEqual([])
  },
)

it("keeps source approval across image retries when the clean commit changes", async () => {
  const build = vi.fn(async (args: string[]) => {
    await writeDigest(args, digest)
    throw new CommandExecutionError("Image push failed", false, 1)
  })
  const s = await scenario(build)
  let sourceRevision = "a".repeat(40)
  s.context.approval = {
    sourceRevision,
    sourceStatus: "",
    sourceFingerprint: await buildFingerprint(s.context.directory),
  }
  const run = s.context.run
  s.context.run = async (executable, args, options) => {
    const result = await run(executable, args, options)
    if (executable !== "git") return result
    return args[0] === "rev-parse" ? sourceRevision : ""
  }
  s.context.ui.select = vi.fn<Select>(async () => {
    sourceRevision = "c".repeat(40)
    return "retry"
  })

  await expect(publishImage(s.context, foundation)).rejects.toMatchObject({ name: "AbortError" })

  expect(s.context.ui.select).toHaveBeenCalledOnce()
  expect(s.azure).toHaveBeenCalledOnce()
  expect(build).toHaveBeenCalledOnce()
  expect(await readdir(s.context.directory)).toEqual([])
})

it("stops publication when an already-dirty source file changes after approval", async () => {
  const build = vi.fn(async (args: string[]) => {
    await writeDigest(args, digest)
    return ""
  })
  const s = await scenario(build)
  const sourceRevision = "a".repeat(40)
  const sourceStatus = " M hub/synthetic-source"
  // The approved fingerprint differs from the current Hub tree, as after an edit to a dirty file.
  // Editing the shared Hub tree here would race with other suites that fingerprint it.
  const sourceFingerprint = "0".repeat(64)
  s.context.approval = { sourceRevision, sourceStatus, sourceFingerprint }
  const run = s.context.run
  s.context.run = async (executable, args, options) => {
    const result = await run(executable, args, options)
    if (executable !== "git") return result
    return args[0] === "status" ? sourceStatus : sourceRevision
  }

  await expect(publishImage(s.context, foundation)).rejects.toMatchObject({ name: "AbortError" })

  expect(s.azure).not.toHaveBeenCalled()
  expect(build).not.toHaveBeenCalled()
})

it.each([false, true])(
  "refuses unattended dirty-source publication even with matching deployment approval %s",
  async (preapproved) => {
    const build = vi.fn(async (args: string[]) => {
      await writeDigest(args, digest)
      return ""
    })
    const s = await scenario(build)
    const sourceStatus = " M hub/Dockerfile"
    if (preapproved)
      s.context.approval = {
        sourceRevision: "a".repeat(40),
        sourceStatus,
        sourceFingerprint: await buildFingerprint(s.context.directory),
      }
    const run = s.context.run
    s.context.run = async (executable, args, options) => {
      const result = await run(executable, args, options)
      return executable === "git" && args[0] === "status" ? sourceStatus : result
    }

    await expect(publishImage(s.context, foundation)).rejects.toMatchObject({ name: "AbortError" })

    expect(s.context.ui.confirm).not.toHaveBeenCalled()
    expect(s.azure).not.toHaveBeenCalled()
    expect(build).not.toHaveBeenCalled()
    expect(await readdir(s.context.directory)).toEqual([])
  },
)

it.each(["retry", "cancel"] as const)(
  "shows full error details without another attempt before choosing to %s",
  async (next) => {
    const registry = "https://packages.example/npm/"
    const headline = "Docker build failed (exit code 1)."
    const diagnostic = [
      ...Array.from({ length: 80 }, (_, index) => `Synthetic build output ${index}`),
      "npm ERR! ECONNRESET registry.npmjs.org",
    ].join("\n")
    const failure = new CommandExecutionError(headline, false, 1, diagnostic)
    const cancelled = new DOMException("Cancelled while inspecting build details", "AbortError")
    let attempts = 0
    const s = await scenario(async (args) => {
      if (++attempts === 1) throw failure
      await writeDigest(args, digest)
      return ""
    })
    s.context.config.npmRegistry = registry
    let detailsRead = false
    s.context.ui.wait = vi.fn(async (message) => {
      expect(message).toContain(diagnostic)
      expect(message).toContain(registry)
      expect(s.run).toHaveBeenCalledTimes(3)
      expect(s.azure).toHaveBeenCalledTimes(1)
      expect(attempts).toBe(1)
      detailsRead = true
      if (next === "cancel") throw cancelled
    })
    let menus = 0
    s.context.ui.select = vi.fn<Select>(async (_message, options) => {
      expect(options.map(({ value }) => value)).toEqual(
        expect.arrayContaining(["details", "retry", "exit"]),
      )
      expect(s.run).toHaveBeenCalledTimes(3)
      expect(s.azure).toHaveBeenCalledTimes(1)
      expect(attempts).toBe(1)
      const notice = s.messages.at(-1)!
      expect(notice).toContain(headline)
      expect(notice).toMatch(/proxy.*configured/i)
      expect(notice).not.toContain("Synthetic build output")
      if (++menus === 1) {
        // Details are shown only on request.
        expect(s.context.ui.wait).not.toHaveBeenCalled()
        return "details"
      }
      expect(detailsRead).toBe(true)
      return menus === 2 ? "retry" : "exit"
    })

    const publication = publishImage(s.context, foundation)
    if (next === "cancel") {
      await expect(publication).rejects.toBe(cancelled)
      expect(attempts).toBe(1)
      expect(s.context.ui.select).toHaveBeenCalledTimes(1)
    } else {
      await expect(publication).resolves.toBe(`${foundation.registry_url}/replica-hub@${digest}`)
      expect(attempts).toBe(2)
      expect(s.context.ui.select).toHaveBeenCalledTimes(2)
    }
    expect(s.context.ui.wait).toHaveBeenCalledTimes(1)
    expect(await readdir(s.context.directory)).toEqual([])
  },
)

it.each(["build", "ACR login"] as const)(
  "propagates cancellation during %s without offering image recovery",
  async (stage) => {
    const cancelled = new CommandExecutionError("Cancelled", true)
    const build = vi.fn(async () => {
      throw cancelled
    })
    const s = await scenario(build)
    s.context.ui.select = vi.fn()
    if (stage === "ACR login") s.azure.mockRejectedValue(cancelled)

    await expect(publishImage(s.context, foundation)).rejects.toBe(cancelled)

    expect(s.context.ui.select).not.toHaveBeenCalled()
    expect(build).toHaveBeenCalledTimes(stage === "build" ? 1 : 0)
    if (stage === "ACR login") expect(s.context.ui.wait).not.toHaveBeenCalled()
    expect(await readdir(s.context.directory)).toEqual([])
  },
)

const pushReset = () =>
  new CommandExecutionError(
    "Build and publish the Hub image failed (exit code 1).",
    false,
    1,
    'ERROR: failed to solve: failed to push registry.azurecr.io/replica-hub:abc: failed to do request: Head "https://registry.azurecr.io/v2/": proxyconnect tcp: dial tcp 192.0.2.1:3128: use of closed network connection',
  )

it("builds and pushes again without a recovery menu after the push loses its connection", async () => {
  let attempts = 0
  const build = vi.fn(async (args: string[]) => {
    if (++attempts === 1) throw pushReset()
    await writeDigest(args, digest)
    return ""
  })
  const s = await scenario(build)

  await expect(publishImage(s.context, foundation, { pushRetryDelays: [0, 0, 0] })).resolves.toBe(
    `registry.azurecr.io/replica-hub@${digest}`,
  )

  expect(build).toHaveBeenCalledTimes(2)
  expect(s.messages).toContainEqual(
    expect.stringMatching(/lost its network connection.*retry 1 of 3/),
  )
  expect(await readdir(s.context.directory)).toEqual([])
})

it("stops after three push retries", async () => {
  const build = vi.fn(async () => {
    throw pushReset()
  })
  const s = await scenario(build)

  await expect(publishImage(s.context, foundation, { pushRetryDelays: [0, 0, 0] })).rejects.toThrow(
    "Build and publish the Hub image failed",
  )

  expect(build).toHaveBeenCalledTimes(4)
})

it.each([
  [
    "a failed build step",
    'ERROR: failed to solve: process "/bin/sh -c npm ci" did not complete successfully: exit code: 1\nnpm error code ECONNRESET',
  ],
  [
    "a denied push",
    "ERROR: failed to solve: failed to push registry.azurecr.io/replica-hub:abc: 401 Unauthorized",
  ],
])("does not build again automatically after %s", async (_case, details) => {
  const failure = new CommandExecutionError(
    "Build and publish the Hub image failed (exit code 1).",
    false,
    1,
    details,
  )
  const build = vi.fn(async () => {
    throw failure
  })
  const s = await scenario(build)

  await expect(publishImage(s.context, foundation, { pushRetryDelays: [0, 0, 0] })).rejects.toBe(
    failure,
  )

  expect(build).toHaveBeenCalledOnce()
})

describe("building in the registry", () => {
  const options = { pushRetryDelays: [0], registryBuild: { pollDelays: [0] } }
  const dropped = () =>
    new CommandExecutionError(
      "Build and publish the Hub image in Azure failed (exit code 1).",
      false,
      1,
      "ERROR: ('Connection aborted.', RemoteDisconnected('Remote end closed connection without response'))",
    )

  async function registry({
    statuses = ["Running", "Succeeded"],
    start,
    showRun,
  }: {
    statuses?: string[]
    start?: () => Promise<string>
    showRun?: (attempt: number) => Promise<string> | undefined
  } = {}) {
    const build = vi.fn(async (args: string[]) => {
      await writeDigest(args, digest)
      return ""
    })
    const s = await scenario(build)
    s.context.imageBuild = "registry"
    const tasks: string[] = []
    let reads = 0
    const local = s.run.getMockImplementation()!
    s.run.mockImplementation(async (executable, args, options) => {
      if (executable !== "az") return local(executable, args, options)
      const context = args[args.indexOf("--no-wait") + 1]!
      tasks.push(await readFile(join(context, args[args.indexOf("--file") + 1]!), "utf8"))
      expect(await readdir(join(context, "hub"))).toContain("Dockerfile")
      // The Azure CLI discards the run with --no-wait and reports its ID only as a warning.
      const id = start ? await start() : "ca1"
      options?.onStderr?.(
        `WARNING: Packing source code into tar to upload...\nWARNING: Queued a run with ID: ${id}`,
      )
      return ""
    })
    s.azure.mockImplementation(async (...args: string[]) => {
      const command = args.slice(0, 3).join(" ")
      if (command === "acr task show-run")
        return (
          showRun?.(++reads) ??
          JSON.stringify({ runId: "ca1", status: statuses.shift() ?? "Succeeded" })
        )
      if (command === "acr repository show") return JSON.stringify(digest)
      if (command === "acr task logs")
        return "Step 3/9 : RUN npm ci\n\u001b[31mnpm error ECONNREFUSED proxy.example\u001b[0m"
      if (args.slice(0, 2).join(" ") === "acr login") return ""
      throw new Error(`Unexpected Azure command ${args.join(" ")}`)
    })
    return { ...s, build, tasks }
  }

  it("builds in Azure without Docker on this machine and reads the digest by the run's unique tag", async () => {
    const s = await registry({
      showRun: (attempt) => (attempt === 1 ? Promise.reject(dropped()) : undefined),
    })
    let digestReads = 0
    const azure = s.azure.getMockImplementation()!
    s.azure.mockImplementation(async (...args: string[]) => {
      if (args[1] === "repository" && ++digestReads === 1) throw dropped()
      return azure(...args)
    })
    s.context.config.npmRegistry = "https://packages.example/npm/"

    await expect(publishImage(s.context, foundation, options)).resolves.toBe(
      `registry.azurecr.io/replica-hub@${digest}`,
    )

    expect(s.build).not.toHaveBeenCalled()
    const commands = s.azure.mock.calls.map((args) => args.slice(0, 3).join(" "))
    expect(commands).not.toContain("acr login --name")
    const start = s.run.mock.calls.find(([executable]) => executable === "az")![1]
    expect(start).toContain("--no-wait")
    expect(start).toContain("00000000-0000-0000-0000-000000000001")
    expect(s.tasks[0]).toContain("stepTimeout: 3600")
    expect(s.tasks[0]).toContain('env: ["DOCKER_BUILDKIT=1"]')
    expect(s.tasks[0]).toMatch(
      /-f hub\/Dockerfile --platform linux\/amd64 --build-arg NPM_REGISTRY=https:\/\/packages\.example\/npm\/ \./,
    )
    const tag = /replica-hub:([\w-]+)/.exec(s.tasks[0]!)![1]
    expect(s.azure.mock.calls.find((args) => args[1] === "repository")).toContain(
      `replica-hub:${tag}`,
    )
    expect(commands.filter((command) => command === "acr task show-run")).toHaveLength(4)
    expect(digestReads).toBe(2)
    expect(s.run.mock.calls.filter(([executable]) => executable === "az")).toHaveLength(1)
    expect(await readdir(s.context.directory)).toEqual([])
  })

  it("starts the build again after the request starting it lost its connection", async () => {
    let attempts = 0
    const s = await registry({
      start: async () => {
        if (++attempts === 1) throw dropped()
        return "ca2"
      },
    })

    await expect(publishImage(s.context, foundation, options)).resolves.toBe(
      `registry.azurecr.io/replica-hub@${digest}`,
    )

    expect(attempts).toBe(2)
  })

  it("does not start another build after a refused start or a failed run, and names the local option", async () => {
    const refused = new CommandExecutionError(
      "Build and publish the Hub image in Azure failed (exit code 1).",
      false,
      1,
      "ERROR: (AuthorizationFailed) The client does not have authorization.",
    )
    for (const s of [
      await registry({ start: () => Promise.reject(refused) }),
      await registry({ statuses: ["Running", "Failed"] }),
    ]) {
      const failure = (await publishImage(s.context, foundation, options).catch(
        (error: unknown) => error,
      )) as CommandExecutionError

      expect(s.run.mock.calls.filter(([executable]) => executable === "az")).toHaveLength(1)
      if (failure === refused) continue
      expect(failure.message).toMatch(/run ca1 ended Failed.*without --registry-image-build/)
      expect(failure.details()).toContain("npm error ECONNREFUSED proxy.example")
      expect(failure.details()).not.toContain("\u001b")
    }
  })

  it("offers a build in Azure after local pushes run out of retries, and builds there when chosen", async () => {
    const s = await registry()
    s.context.imageBuild = undefined
    s.build.mockImplementation(async () => {
      throw pushReset()
    })
    s.context.ui.select = vi.fn<Select>(async (_message, choices) => {
      expect(choices.map(({ value }) => value)).toEqual(expect.arrayContaining(["retry", "azure"]))
      return "azure"
    })

    await expect(publishImage(s.context, foundation, options)).resolves.toBe(
      `registry.azurecr.io/replica-hub@${digest}`,
    )

    // One push and one automatic retry, then the recovery choice starts a single run in Azure.
    expect(s.build).toHaveBeenCalledTimes(2)
    expect(s.run.mock.calls.filter(([executable]) => executable === "az")).toHaveLength(1)
    expect(s.context.ui.select).toHaveBeenCalledOnce()
  })

  it("builds on this machine when the operator chooses it after a failed run", async () => {
    const s = await registry({ statuses: ["Failed"] })
    s.context.ui.select = vi.fn<Select>(async (_message, choices) => {
      expect(choices.map(({ value }) => value)).toContain("local")
      return "local"
    })

    await expect(publishImage(s.context, foundation, options)).resolves.toBe(
      `registry.azurecr.io/replica-hub@${digest}`,
    )

    expect(s.build).toHaveBeenCalledOnce()
    expect(s.azure.mock.calls.map((args) => args.slice(0, 2).join(" "))).toContain("acr login")
  })
})
