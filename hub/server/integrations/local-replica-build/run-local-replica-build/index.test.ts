import { execFile } from "node:child_process"
import type * as childProcess from "node:child_process"
import type { SpawnOptions } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import type * as fs from "node:fs/promises"
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import { describe, expect, it, onTestFinished, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  beforeRemove: vi.fn<(target: Parameters<typeof fs.rm>[0]) => void>(),
  failWorktreeRemove: vi.fn<() => boolean>(),
}))
vi.mock("node:child_process", async (importOriginal) => {
  const original = await importOriginal<typeof childProcess>()
  return {
    ...original,
    spawn: (command: string, arguments_: string[], options: SpawnOptions) => {
      if (
        command === "git" &&
        arguments_.includes("worktree") &&
        arguments_.includes("remove") &&
        mocks.failWorktreeRemove()
      ) {
        return original.spawn(
          process.execPath,
          ["-e", 'console.error("synthetic git cleanup failure"); process.exitCode = 1'],
          options,
        )
      }
      return original.spawn(command, arguments_, options)
    },
  }
})
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof fs>()
  return {
    ...original,
    rm: async (...arguments_: Parameters<typeof fs.rm>) => {
      mocks.beforeRemove(arguments_[0])
      return original.rm(...arguments_)
    },
  }
})

import { runLocalReplicaBuild } from "."

const execute = promisify(execFile)

async function createFixture() {
  const root = path.resolve(import.meta.dirname, `.test-${randomUUID()}`)
  await mkdir(root)
  onTestFinished(() => rm(root, { force: true, recursive: true }))
  const repository = path.join(root, "prototype")
  const actionRoot = path.join(root, "action")
  const scripts = path.join(actionRoot, "scripts")
  const bin = path.join(root, "bin")
  await mkdir(repository)
  await mkdir(bin)
  for (const name of [
    "validate-repository",
    "validate-build-output",
    "capture-screenshots",
    "create-package",
  ]) {
    await mkdir(path.join(scripts, name), { recursive: true })
  }
  await writeFile(path.join(repository, "source.txt"), "committed")
  await execute("git", ["init", "-b", "main"], { cwd: repository })
  await execute("git", ["config", "user.name", "Local Builder"], { cwd: repository })
  await execute("git", ["config", "user.email", "builder@example.com"], { cwd: repository })
  await execute("git", ["add", "source.txt"], { cwd: repository })
  await execute("git", ["commit", "-m", "Add source"], { cwd: repository })
  const { stdout } = await execute("git", ["rev-parse", "HEAD"], { cwd: repository })
  await writeFile(path.join(repository, "source.txt"), "uncommitted")
  await writeFile(path.join(repository, "untracked.txt"), "must not build")

  await writeFile(
    path.join(scripts, "validate-repository/index.mjs"),
    `import { access } from "node:fs/promises"
const root = process.argv[process.argv.indexOf("--root") + 1]
await access(root + "/source.txt")
`,
  )
  await writeFile(
    path.join(scripts, "validate-build-output/index.mjs"),
    `import { access } from "node:fs/promises"
const root = process.argv[process.argv.indexOf("--root") + 1]
await access(root + "/dist/index.html")
`,
  )
  await writeFile(
    path.join(scripts, "capture-screenshots/index.mjs"),
    `import { mkdir, writeFile } from "node:fs/promises"
const output = process.argv[process.argv.indexOf("--screenshots") + 1]
await mkdir(output, { recursive: true })
await writeFile(output + "/desktop.png", "screenshot")
`,
  )
  await writeFile(
    path.join(scripts, "create-package/index.mjs"),
    `import { cp, mkdir } from "node:fs/promises"
const root = process.argv[process.argv.indexOf("--root") + 1]
const screenshots = process.argv[process.argv.indexOf("--screenshots") + 1]
const output = process.argv[process.argv.indexOf("--output") + 1]
await mkdir(output, { recursive: true })
await cp(root + "/dist", output + "/dist", { recursive: true })
await cp(screenshots, output + "/screenshots", { recursive: true })
`,
  )
  const fakeDocker = path.join(bin, "docker")
  await writeFile(
    fakeDocker,
    `#!/usr/bin/env node
import { existsSync } from "node:fs"
import { access, appendFile, mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
await appendFile(process.env.DOCKER_COMMAND_LOG, JSON.stringify(process.argv.slice(2)) + "\\n")
if (process.argv[2] === "rm") process.exit(0)
const mount = process.argv[process.argv.indexOf("--mount") + 1]
const source = mount.slice("type=bind,source=".length, mount.indexOf(",target="))
const home = process.argv.find(argument => argument.startsWith("HOME="))?.slice(5)
const mounts = process.argv.flatMap((argument, index) =>
  argument === "--mount" ? [process.argv[index + 1]] : []
)
const homeMount = mounts.find(argument => home === argument.slice(argument.indexOf(",target=") + 8))
if (!homeMount) throw new Error("HOME must be a writable mounted directory")
const hostHome = homeMount.slice("type=bind,source=".length, homeMount.indexOf(",target="))
try {
  await access(source + "/untracked.txt")
  process.exit(2)
} catch {}
const commandArguments = process.argv.slice(process.argv.indexOf(process.env.ACTION_BUILD_IMAGE) + 1)
const command = commandArguments[0] === "sh" ? commandArguments.at(-1) : commandArguments.join(" ")
if (command === "npm ci" || command === "npm ci && npm run build") {
  await writeFile(source + "/dependencies-installed", "ready")
  await writeFile(path.join(hostHome, "lifecycle-download"), "downloaded during install")
  if (process.env.FAIL_INSTALL === "true") {
    console.error("synthetic install failure")
    process.exit(1)
  }
  if (process.env.HANG_INSTALL === "true") {
    setInterval(() => {}, 1_000)
    await new Promise(() => {})
  }
  if (process.env.PAUSE_INSTALL === "true") {
    while (!existsSync(process.env.INSTALL_RELEASE)) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    await writeFile(process.env.INSTALL_RELEASE + ".completed", "done")
  }
  if (command === "npm ci") process.exit(0)
}
await access(source + "/dependencies-installed")
if (await readFile(path.join(hostHome, "lifecycle-download"), "utf8") !== "downloaded during install") {
  throw new Error("Install HOME did not survive into the build")
}
if (process.env.HANG_BUILD === "true") {
  setInterval(() => {}, 1_000)
  await new Promise(() => {})
}
const content = await readFile(source + "/source.txt", "utf8")
await mkdir(source + "/dist")
await writeFile(source + "/dist/index.html", content)
`,
    { mode: 0o755 },
  )
  const action = await readFile(
    path.resolve(import.meta.dirname, "../../../../../actions/build/action.yml"),
    "utf8",
  )
  const image = action.match(/node:\S+@sha256:[0-9a-f]{64}/)?.[0]
  expect(image).toBeDefined()
  vi.stubEnv("ACTION_BUILD_IMAGE", image)
  const commandLog = path.join(root, "docker-commands.jsonl")
  vi.stubEnv("DOCKER_COMMAND_LOG", commandLog)
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`)
  vi.stubEnv("npm_config_registry", "https://registry.example.test/")

  return {
    root,
    image,
    commandLog,
    input: {
      repositoryPath: repository,
      commitSha: stdout.trim(),
      actionRoot,
      temporaryRoot: root,
      executionTimeoutMs: 60_000,
      onCleanupError: vi.fn(),
    },
  }
}

function dockerCommands(commandLog: string): string[][] {
  if (!existsSync(commandLog)) return []
  return readFileSync(commandLog, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string[])
}

async function waitFor(condition: () => boolean, realSetTimeout: typeof setTimeout) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (condition()) return true
    await new Promise<void>((resolve) => realSetTimeout(resolve, 50))
  }
  return condition()
}

describe("runLocalReplicaBuild()", () => {
  it("runs the shared action stages in the action's pinned image against only the requested committed checkout", async () => {
    const { image, commandLog, input } = await createFixture()
    const result = await runLocalReplicaBuild(input)
    onTestFinished(() => result.cleanup())

    await expect(
      readFile(path.join(result.packageDirectory, "dist/index.html"), "utf8"),
    ).resolves.toBe("committed")
    await expect(
      access(path.join(result.packageDirectory, "screenshots/desktop.png")),
    ).resolves.toBe(undefined)
    const commands: string[][] = (await readFile(commandLog, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as string[])
    expect(commands).toHaveLength(2)
    for (const command of commands) {
      expect(command[0]).toBe("run")
      expect(command).toEqual(
        expect.arrayContaining([
          "--rm",
          "--cap-drop=ALL",
          "--security-opt=no-new-privileges",
          "--pids-limit=512",
          "--memory=2g",
          "--cpus=2",
          "--user",
          `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
          "--workdir",
          "/workspace",
          image,
        ]),
      )
    }
    const [install, build] = commands as [string[], string[]]
    const npmCommands = commands.map((command) => {
      const arguments_ = command.slice(command.indexOf(image!) + 1)
      return arguments_[0] === "sh" ? arguments_.at(-1) : arguments_.join(" ")
    })
    expect(npmCommands).toEqual(["npm ci", "npm run build"])
    expect(install).toContain("npm_config_registry=https://registry.example.test/")
    expect(install).not.toContain("--network=none")
    expect(install[install.indexOf("--network") + 1]).not.toBe("none")
    expect(
      build.includes("--network=none") || build[build.indexOf("--network") + 1] === "none",
    ).toBe(true)
    expect(build[build.indexOf("--mount") + 1]).toBe(install[install.indexOf("--mount") + 1])
    const home = install.find((argument) => argument.startsWith("HOME="))!.slice(5)
    expect(build).toContain(`HOME=${home}`)
    const homeMount = install.find((argument) => argument.endsWith(`,target=${home}`))!
    expect(build).toContain(homeMount)
    const hostHome = homeMount.slice("type=bind,source=".length, homeMount.indexOf(",target="))
    await expect(readFile(path.join(hostHome, "lifecycle-download"), "utf8")).resolves.toBe(
      "downloaded during install",
    )
    await result.cleanup()
    await expect(access(hostHome)).rejects.toThrow()

    await writeFile(commandLog, "")
    vi.stubEnv("HANG_BUILD", "true")
    await expect(
      runLocalReplicaBuild({
        ...input,
        executionTimeoutMs: 5_000,
      }),
    ).rejects.toThrow("Prototype build exceeded 1 minutes.")
    const timedOutCommands: string[][] = (await readFile(commandLog, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as string[])
    expect(timedOutCommands.map((command) => command[0])).toEqual(["run", "run", "rm"])
    const timedOutBuild = timedOutCommands[1]!
    expect(timedOutCommands[2]).toEqual([
      "rm",
      "--force",
      timedOutBuild[timedOutBuild.indexOf("--name") + 1],
    ])

    vi.stubEnv("HANG_BUILD", "false")
    vi.stubEnv("HANG_INSTALL", "true")
    await writeFile(commandLog, "")
    const realSetTimeout = setTimeout
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      const installResult = runLocalReplicaBuild({
        ...input,
        executionTimeoutMs: 20 * 60_000,
      })
      const rejection = expect(installResult).rejects.toThrow(
        "Prototype dependency installation exceeded 20 minutes.",
      )
      for (
        let attempt = 0;
        attempt < 100 && !readFileSync(commandLog, "utf8").includes('"run"');
        attempt++
      ) {
        await new Promise((resolve) => realSetTimeout(resolve, 50))
      }
      expect(readFileSync(commandLog, "utf8")).toContain('"run"')
      await vi.advanceTimersByTimeAsync(20 * 60_000)
      await rejection
    } finally {
      vi.useRealTimers()
    }
  }, 30_000)

  it.each([
    ["no wall-clock change", 0],
    ["a forward wall-clock jump", 60_000],
    ["a backward wall-clock jump", -60_000],
  ])(
    "shares the elapsed budget across install and build with %s",
    async (_description, jump) => {
      const { root, commandLog, input } = await createFixture()
      const release = path.join(root, "release-install")
      vi.stubEnv("PAUSE_INSTALL", "true")
      vi.stubEnv("INSTALL_RELEASE", release)
      vi.stubEnv("HANG_BUILD", "true")
      const realSetTimeout = setTimeout
      const nodePerformance = performance
      vi.useFakeTimers({ toFake: ["Date", "performance", "hrtime", "setTimeout", "clearTimeout"] })
      const performanceClock = vi
        .spyOn(nodePerformance, "now")
        .mockImplementation(() => performance.now())
      let outcome: { status: "resolved" | "rejected"; error?: unknown } | undefined
      const completion = runLocalReplicaBuild({ ...input, executionTimeoutMs: 90_000 }).then(
        (result) => {
          onTestFinished(() => result.cleanup())
          outcome = { status: "resolved" }
        },
        (error: unknown) => {
          outcome = { status: "rejected", error }
        },
      )
      try {
        expect(
          await waitFor(
            () => dockerCommands(commandLog).length > 0 || outcome !== undefined,
            realSetTimeout,
          ),
        ).toBe(true)
        expect(outcome).toBeUndefined()
        await vi.advanceTimersByTimeAsync(89_000)
        vi.setSystemTime(Date.now() + jump)
        await writeFile(release, "ready")
        expect(
          await waitFor(
            () => dockerCommands(commandLog).length >= 2 || outcome !== undefined,
            realSetTimeout,
          ),
        ).toBe(true)
        expect(dockerCommands(commandLog).map(([command]) => command)).toEqual(["run", "run"])
        expect(outcome).toBeUndefined()

        await vi.advanceTimersByTimeAsync(999)
        expect(outcome).toBeUndefined()
        await vi.advanceTimersByTimeAsync(1)
        expect(await waitFor(() => outcome !== undefined, realSetTimeout)).toBe(true)
        expect(outcome).toMatchObject({ status: "rejected" })
        const buildError = (outcome as { error?: unknown } | undefined)?.error
        expect(buildError).toBeInstanceOf(Error)
        expect(buildError instanceof Error ? buildError.message : "").toMatch(
          /\bbuild\b.*\b2 minutes\b/i,
        )
        expect(dockerCommands(commandLog).map(([command]) => command)).toEqual(["run", "run", "rm"])
      } finally {
        await writeFile(release, "ready")
        await vi.advanceTimersByTimeAsync(120_000)
        await completion
        performanceClock.mockRestore()
        vi.useRealTimers()
      }
    },
    20_000,
  )

  it("does not start the build after the elapsed budget expires, even if the wall clock moves back", async () => {
    const { root, commandLog, input } = await createFixture()
    const release = path.join(root, "release-install")
    vi.stubEnv("PAUSE_INSTALL", "true")
    vi.stubEnv("INSTALL_RELEASE", release)
    const realSetTimeout = setTimeout
    const nodePerformance = performance
    vi.useFakeTimers({ toFake: ["Date", "performance", "hrtime", "setTimeout", "clearTimeout"] })
    const performanceClock = vi
      .spyOn(nodePerformance, "now")
      .mockImplementation(() => performance.now())
    const fakeSetTimeout = setTimeout
    const delayedTimers = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation((callback, delay) => fakeSetTimeout(callback, (delay ?? 0) + 60_000))
    let outcome: { status: "resolved" | "rejected"; error?: unknown } | undefined
    const completion = runLocalReplicaBuild({ ...input, executionTimeoutMs: 20_000 }).then(
      (result) => {
        onTestFinished(() => result.cleanup())
        outcome = { status: "resolved" }
      },
      (error: unknown) => {
        outcome = { status: "rejected", error }
      },
    )
    try {
      expect(
        await waitFor(
          () => dockerCommands(commandLog).length > 0 || outcome !== undefined,
          realSetTimeout,
        ),
      ).toBe(true)
      expect(outcome).toBeUndefined()
      await vi.advanceTimersByTimeAsync(20_001)
      vi.setSystemTime(Date.now() - 60_000)
      await writeFile(release, "ready")
      expect(await waitFor(() => outcome !== undefined, realSetTimeout)).toBe(true)
      expect.soft(existsSync(`${release}.completed`)).toBe(true)
      expect.soft(outcome).toMatchObject({ status: "rejected" })
      const buildError = (outcome as { error?: unknown } | undefined)?.error
      expect.soft(buildError).toBeInstanceOf(Error)
      expect
        .soft(buildError instanceof Error ? buildError.message : "")
        .toMatch(/\bbuild\b.*exceeded/i)
      expect.soft(dockerCommands(commandLog).map(([command]) => command)).toEqual(["run"])
    } finally {
      await writeFile(release, "ready")
      await vi.advanceTimersByTimeAsync(120_000)
      await completion
      delayedTimers.mockRestore()
      performanceClock.mockRestore()
      vi.useRealTimers()
    }
  }, 20_000)

  it("reports cleanup failure without replacing the installation failure", async () => {
    const { root, input } = await createFixture()
    const cleanupError = new Error("synthetic cleanup failure")
    mocks.beforeRemove.mockImplementation((target) => {
      if (
        typeof target === "string" &&
        target.startsWith(path.join(root, "replica-local-build-"))
      ) {
        throw cleanupError
      }
    })
    vi.stubEnv("FAIL_INSTALL", "true")
    const failure: unknown = await runLocalReplicaBuild(input).then(
      (result) => {
        onTestFinished(() => result.cleanup())
        return undefined
      },
      (error: unknown) => error,
    )

    expect.soft(failure).not.toBe(cleanupError)
    expect
      .soft(failure instanceof Error ? failure.message : "")
      .toContain("synthetic install failure")
    expect.soft(input.onCleanupError).toHaveBeenCalledExactlyOnceWith(cleanupError)
  })

  it("reports Git checkout cleanup failure without replacing the installation failure", async () => {
    const { root, input } = await createFixture()
    mocks.failWorktreeRemove.mockReturnValue(true)
    vi.stubEnv("FAIL_INSTALL", "true")
    const failure: unknown = await runLocalReplicaBuild(input).then(
      (result) => {
        onTestFinished(() => result.cleanup())
        return undefined
      },
      (error: unknown) => error,
    )

    expect(failure instanceof Error ? failure.message : "").toContain("synthetic install failure")
    expect(input.onCleanupError).toHaveBeenCalledTimes(1)
    const cleanupError: unknown = input.onCleanupError.mock.calls[0]?.[0]
    expect(cleanupError).toBeInstanceOf(Error)
    expect(cleanupError instanceof Error ? cleanupError.message : "").toContain(
      "synthetic git cleanup failure",
    )
    const removedDirectories = mocks.beforeRemove.mock.calls
      .map(([target]) => target)
      .filter(
        (target): target is string =>
          typeof target === "string" && target.startsWith(path.join(root, "replica-local-build-")),
      )
    expect(removedDirectories).toHaveLength(1)
    await expect(access(removedDirectories[0]!)).rejects.toMatchObject({ code: "ENOENT" })
  })

  it("rejects a successful build's cleanup when removing its temporary files fails", async () => {
    const { root, input } = await createFixture()
    const result = await runLocalReplicaBuild(input)
    onTestFinished(() => {
      mocks.beforeRemove.mockReset()
      return result.cleanup()
    })
    const cleanupError = new Error("synthetic cleanup failure")
    mocks.beforeRemove.mockImplementation((target) => {
      if (
        typeof target === "string" &&
        target.startsWith(path.join(root, "replica-local-build-"))
      ) {
        throw cleanupError
      }
    })

    await expect(result.cleanup()).rejects.toBe(cleanupError)
  })
})
