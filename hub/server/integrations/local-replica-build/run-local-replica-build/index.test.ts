import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { runLocalReplicaBuild } from "."

const execute = promisify(execFile)

describe("runLocalReplicaBuild()", () => {
  it("runs the shared action stages in the action's pinned image against only the requested committed checkout", async () => {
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
  if (process.env.HANG_INSTALL === "true") {
    setInterval(() => {}, 1_000)
    await new Promise(() => {})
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
    vi.stubEnv("npm_config_registry", "https://packagefeedproxy.microsoft.io/npm/")

    const result = await runLocalReplicaBuild({
      repositoryPath: repository,
      commitSha: stdout.trim(),
      actionRoot,
      temporaryRoot: root,
      executionTimeoutMs: 60_000,
    })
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
    expect(install).toContain("npm_config_registry=https://packagefeedproxy.microsoft.io/npm/")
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
        repositoryPath: repository,
        commitSha: stdout.trim(),
        actionRoot,
        temporaryRoot: root,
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
        repositoryPath: repository,
        commitSha: stdout.trim(),
        actionRoot,
        temporaryRoot: root,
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

    vi.stubEnv("HANG_INSTALL", "false")
    vi.stubEnv("HANG_BUILD", "true")
    await writeFile(commandLog, "")
    const now = Date.now()
    const clock = vi
      .spyOn(Date, "now")
      .mockImplementation(() =>
        existsSync(commandLog) && readFileSync(commandLog, "utf8").includes('"run"')
          ? now + 20 * 60_000 - 1_000
          : now,
      )
    await expect(
      runLocalReplicaBuild({
        repositoryPath: repository,
        commitSha: stdout.trim(),
        actionRoot,
        temporaryRoot: root,
        executionTimeoutMs: 20 * 60_000,
      }),
    ).rejects.toThrow("Prototype build exceeded 20 minutes.")
    clock.mockRestore()
    const shortBudgetCommands = (await readFile(commandLog, "utf8")).trim().split("\n")
    expect(shortBudgetCommands.map((line) => (JSON.parse(line) as string[])[0])).toEqual([
      "run",
      "run",
      "rm",
    ])

    vi.stubEnv("HANG_BUILD", "false")
    await writeFile(commandLog, "")
    vi.spyOn(Date, "now").mockImplementation(() =>
      existsSync(commandLog) && readFileSync(commandLog, "utf8").includes('"run"')
        ? now + 20 * 60_000 + 1
        : now,
    )
    await expect(
      runLocalReplicaBuild({
        repositoryPath: repository,
        commitSha: stdout.trim(),
        actionRoot,
        temporaryRoot: root,
        executionTimeoutMs: 20 * 60_000,
      }),
    ).rejects.toThrow("Prototype build exceeded 20 minutes.")
    const expiredCommands = (await readFile(commandLog, "utf8")).trim().split("\n")
    expect(expiredCommands.map((line) => (JSON.parse(line) as string[])[0])).toEqual(["run"])
  }, 30_000)
})
