import { spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { expect, it, vi } from "vitest"

import type { WizardUI } from "./types.ts"

vi.mock("ink", async (importOriginal) => {
  const ink = await importOriginal<typeof import("ink")>()
  return {
    ...ink,
    render(): ReturnType<typeof ink.render> {
      return {
        rerender() {},
        unmount() {},
        waitUntilExit: async () => undefined,
        waitUntilRenderFlush: async () => undefined,
        cleanup() {},
        clear() {},
      }
    },
  }
})

it("keeps command diagnostics out of unattended CLI output and their credentials out of local telemetry", async () => {
  const directory = resolve(`.installer-cli-test-${randomUUID()}`)
  await mkdir(directory, { mode: 0o700 })
  const configPath = join(directory, "installation.json")
  const secret = "Sup3rS3cretUnattendedPassw0rd"
  await writeFile(
    configPath,
    JSON.stringify({
      version: 1,
      cloud: "azure",
      name: "test-hub",
      owner: "platform-team",
      azure: {
        subscriptionId: "00000000-0000-0000-0000-000000000001",
        tenantId: "00000000-0000-0000-0000-000000000002",
        location: "eastus2",
        resourceGroup: "test-hub-rg",
      },
    }),
    { mode: 0o600 },
  )
  const commands = join(directory, "offline-commands.mjs")
  await writeFile(
    commands,
    `
    import { createRequire, syncBuiltinESMExports } from "node:module";
    const childProcess = createRequire(import.meta.url)("node:child_process");
    const spawn = childProcess.spawn;
    const programs = ${JSON.stringify({
      az: `process.stderr.write(${JSON.stringify(`synthetic failure; password=${secret}`)}, () => process.exit(37))`,
      terraform: 'process.stdout.write(JSON.stringify({ terraform_version: "1.17.1" }))',
      docker: "process.exit(0)",
    })};
    childProcess.spawn = (executable, args, options) => {
      if (!Object.hasOwn(programs, executable)) throw new Error("Unexpected offline command");
      return spawn(process.execPath, ["--eval", programs[executable]], options);
    };
    syncBuiltinESMExports();
  `,
    { mode: 0o600 },
  )
  const draft = `${configPath}.draft.json`
  const draftContents = "synthetic draft that unattended execution must not consume\n"
  await writeFile(draft, draftContents, { mode: 0o600 })

  try {
    const child = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        commands,
        "installer/index.tsx",
        "--config",
        configPath,
        "--non-interactive",
        "--approve-deployment",
      ],
      {
        cwd: process.cwd(),
        env: { ...process.env, PATH: "", TSX_DISABLE_CACHE: "1" },
        encoding: "utf8",
        timeout: 15_000,
      },
    )

    expect(child.error).toBeUndefined()
    expect(child.status).not.toBe(0)
    expect(child.signal).toBeNull()
    const output = `${child.stdout}\n${child.stderr}`
    expect(output).toMatch(/Azure|failed|prerequisite/i)
    expect(output).not.toContain(secret)
    const logs = join(directory, "logs")
    const files = await readdir(logs)
    expect(files.length).toBeGreaterThan(0)
    const telemetry = (
      await Promise.all(files.map((filename) => readFile(join(logs, filename), "utf8")))
    ).join("\n")
    expect(telemetry).not.toContain(secret)
    const records = telemetry
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as {
            event: string
            status?: string
            details?: string
            attributes?: { exit_code?: number }
          },
      )
    expect(records).toContainEqual(
      expect.objectContaining({
        event: "span.completed",
        status: "error",
        attributes: expect.objectContaining({ exit_code: 37 }),
      }),
    )
    expect(records).toContainEqual(
      expect.objectContaining({
        event: "command.failed",
        details: "synthetic failure; password=[redacted]",
      }),
    )
    expect(await readFile(draft, "utf8")).toBe(draftContents)
    expect(await readdir(directory)).not.toContain("installation.json.draft.json.lock")
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it.each(["exit", "create"] as const)(
  "runs the actual CLI entry %s before local writers, diagnostics, or commands",
  async (action) => {
    vi.resetModules()
    const directory = resolve(`.installer-cli-entry-test-${randomUUID()}`)
    await mkdir(directory, { mode: 0o700 })
    const path = join(directory, "new.json")
    const argv = process.argv
    const exitCode = process.exitCode
    const stdinTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY")
    const stdoutTTY = Object.getOwnPropertyDescriptor(process.stdout, "isTTY")
    const events: string[] = []
    try {
      process.argv = [process.execPath, resolve("installer/index.tsx"), "--config", path]
      process.exitCode = undefined
      Object.defineProperty(process.stdin, "isTTY", {
        configurable: true,
        value: true,
      })
      Object.defineProperty(process.stdout, "isTTY", {
        configurable: true,
        value: true,
      })
      const entry = await import("./entry/index.ts")
      const terminal = await import("./terminal/index.tsx")
      const session = await import("./session/index.ts")
      const telemetry = await import("./telemetry/index.ts")
      const command = await import("./command/index.ts")
      const wizard = await import("./wizard/index.ts")
      const select = entry.selectInstallerEntry
      const open = session.openSession
      const validate = entry.validateInstallerEntry
      const startTelemetry = telemetry.startInstallerTelemetry
      const ui: WizardUI & { close(): Promise<void>; summary(): undefined } = {
        cloud: vi.fn(),
        text: vi.fn(),
        confirm: vi.fn(),
        wait: vi.fn(),
        status: vi.fn(),
        welcome: vi.fn(),
        select: vi.fn<WizardUI["select"]>(async (_message, options) => {
          events.push("entry menu")
          expect(options.map(({ value }) => value)).toContain(action)
          expect(await readdir(directory)).toEqual([])
          return action
        }),
        close: vi.fn(async () => {
          events.push("terminal restored")
        }),
        summary: () => undefined,
      }
      let controller: AbortController | undefined
      vi.spyOn(terminal, "createTerminalUI").mockImplementation((abort) => {
        controller = abort
        return ui
      })
      vi.spyOn(entry, "selectInstallerEntry").mockImplementation(async (terminalUI, options) => {
        expect(options.configPath).toBe(path)
        return select(terminalUI, { ...options, directory })
      })
      const writer = vi.spyOn(session, "openSession").mockImplementation(async (...args) => {
        events.push("writer opened")
        return open(...args)
      })
      const validation = vi
        .spyOn(entry, "validateInstallerEntry")
        .mockImplementation(async (...args) => {
          await validate(...args)
          events.push("selection validated")
        })
      const diagnostics = vi
        .spyOn(telemetry, "startInstallerTelemetry")
        .mockImplementation(async (...args) => {
          events.push("diagnostics started")
          return startTelemetry(...args)
        })
      const run = vi.spyOn(command, "runCommand").mockImplementation(async () => {
        throw new Error("Startup test must not invoke a real command")
      })
      const questionnaire = vi.spyOn(wizard, "runWizard").mockImplementation(async (options) => {
        events.push("questionnaire")
        expect(options.entryAction).toBe("create")
        expect(options.path).toBe(path)
        expect(options.existing).toBeUndefined()
        expect(options.session?.draft).toBeUndefined()
        expect(controller).toBeInstanceOf(AbortController)
        expect(options.signal).toBe(controller!.signal)
        return "Synthetic questionnaire completed"
      })
      const output = vi.spyOn(console, "log").mockImplementation(() => {
        events.push("shell report")
      })
      const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)

      await import("./index.tsx")

      expect(process.exitCode ?? 0).toBe(0)
      expect(run).not.toHaveBeenCalled()
      expect(ui.close).toHaveBeenCalledOnce()
      expect(events.indexOf("shell report")).toBeGreaterThan(events.indexOf("terminal restored"))
      if (action === "exit") {
        expect(events).toEqual(["entry menu", "terminal restored", "shell report"])
        expect(writer).not.toHaveBeenCalled()
        expect(validation).not.toHaveBeenCalled()
        expect(diagnostics).not.toHaveBeenCalled()
        expect(questionnaire).not.toHaveBeenCalled()
        expect(errors).not.toHaveBeenCalled()
        expect(output).toHaveBeenCalledWith(expect.stringMatching(/exited|no local files/i))
        expect(await readdir(directory)).toEqual([])
      } else {
        expect(events).toEqual([
          "entry menu",
          "writer opened",
          "selection validated",
          "diagnostics started",
          "questionnaire",
          "terminal restored",
          "shell report",
        ])
        expect(writer).toHaveBeenCalledWith(path, { fresh: true })
        expect(diagnostics).toHaveBeenCalledWith(path)
        expect(await readdir(directory)).toEqual(["logs"])
      }
    } finally {
      process.argv = argv
      process.exitCode = exitCode
      if (stdinTTY) Object.defineProperty(process.stdin, "isTTY", stdinTTY)
      else Reflect.deleteProperty(process.stdin, "isTTY")
      if (stdoutTTY) Object.defineProperty(process.stdout, "isTTY", stdoutTTY)
      else Reflect.deleteProperty(process.stdout, "isTTY")
      vi.restoreAllMocks()
      await rm(directory, { recursive: true, force: true })
    }
  },
)

it.each([
  { preserved: "an unrelated warning", nonRecoverable: false },
  { preserved: "a later non-recoverable command error", nonRecoverable: true },
])(
  "clears a recovered Terraform command error and retains $preserved",
  async ({ nonRecoverable }) => {
    vi.resetModules()
    const directory = resolve(`.installer-cli-retry-test-${randomUUID()}`)
    await mkdir(directory, { mode: 0o700 })
    const path = join(directory, "new.json")
    const argv = process.argv
    const exitCode = process.exitCode
    const stdinTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY")
    const stdoutTTY = Object.getOwnPropertyDescriptor(process.stdout, "isTTY")
    const originalError = "Synthetic Terraform initialization failure"
    const unrelatedWarning = "Synthetic unrelated warning"
    const commandFailure = "Synthetic non-recoverable command failure"
    let summaryAfterRetry: string | undefined
    let summaryAfterCommand: string | undefined
    let attempts = 0
    try {
      process.argv = [process.execPath, resolve("installer/index.tsx"), "--config", path]
      process.exitCode = undefined
      Object.defineProperty(process.stdin, "isTTY", { configurable: true, value: true })
      Object.defineProperty(process.stdout, "isTTY", { configurable: true, value: true })

      const entry = await import("./entry/index.ts")
      const terminal = await import("./terminal/index.tsx")
      const command = await import("./command/index.ts")
      const wizard = await import("./wizard/index.ts")
      const { terraformModule } = await import("../terraform/index.ts")
      const createTerminal = terminal.createTerminalUI
      let activeTerminal: ReturnType<typeof createTerminal> | undefined
      vi.spyOn(terminal, "createTerminalUI").mockImplementation((abort, options) => {
        const ui = createTerminal(abort, options)
        activeTerminal = ui
        ui.select = vi.fn(async () => "retry")
        return ui
      })
      vi.spyOn(entry, "selectInstallerEntry").mockResolvedValue({ action: "create", path })
      vi.spyOn(command, "runCommand").mockImplementation(async (executable, args) => {
        if (executable === "synthetic-tool")
          throw new command.CommandExecutionError(commandFailure, false, 1)
        expect(executable).toBe("terraform")
        expect(args[1]).toBe("init")
        if (++attempts === 1) throw new command.CommandExecutionError(originalError, false, 1)
        return ""
      })
      vi.spyOn(wizard, "runWizard").mockImplementation(async ({ run, ui, signal }) => {
        ui.notice?.("warning", unrelatedWarning)
        await terraformModule({
          directory: join(directory, "module"),
          dataDirectory: join(directory, "terraform"),
          env: {},
          run,
          ui,
          signal,
        }).init("backend.hcl")
        summaryAfterRetry = activeTerminal?.summary()
        if (nonRecoverable) {
          await expect(run("synthetic-tool", ["fail"])).rejects.toThrow(commandFailure)
          summaryAfterCommand = activeTerminal?.summary()
        }
        throw new Error("Synthetic later failure")
      })
      vi.spyOn(console, "log").mockImplementation(() => undefined)
      const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)

      await import("./index.tsx")

      const output = errors.mock.calls.flat().map(String).join("\n")
      expect(attempts).toBe(2)
      expect(summaryAfterRetry).toBe(unrelatedWarning)
      expect(process.exitCode).toBe(1)
      expect(output).toContain("Synthetic later failure")
      if (nonRecoverable) {
        expect(summaryAfterCommand).toBe(commandFailure)
        expect(output).toContain(commandFailure)
      } else {
        expect(output).toContain(unrelatedWarning)
      }
      expect(output).not.toContain(originalError)
    } finally {
      process.argv = argv
      process.exitCode = exitCode
      if (stdinTTY) Object.defineProperty(process.stdin, "isTTY", stdinTTY)
      else Reflect.deleteProperty(process.stdin, "isTTY")
      if (stdoutTTY) Object.defineProperty(process.stdout, "isTTY", stdoutTTY)
      else Reflect.deleteProperty(process.stdout, "isTTY")
      vi.restoreAllMocks()
      await rm(directory, { recursive: true, force: true })
    }
  },
)

it("loads the shared inputs before resuming an unfinished setup", async () => {
  vi.resetModules()
  const directory = resolve(`.installer-cli-resume-test-${randomUUID()}`)
  await mkdir(directory, { mode: 0o700 })
  const path = join(directory, "saved.json")
  const argv = process.argv
  const exitCode = process.exitCode
  const stdinTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY")
  const stdoutTTY = Object.getOwnPropertyDescriptor(process.stdout, "isTTY")
  const saved = {
    version: 1 as const,
    cloud: "azure" as const,
    name: "test-hub",
    owner: "test-team",
    azure: {
      subscriptionId: "00000000-0000-0000-0000-000000000001",
      tenantId: "00000000-0000-0000-0000-000000000002",
      location: "eastus2",
      resourceGroup: "test-hub-group",
    },
  }
  const published = { ...saved, npmRegistry: "https://proxy.example/npm/" }
  try {
    process.argv = [
      process.execPath,
      resolve("installer/index.tsx"),
      "--config",
      path,
      "--no-fullscreen",
    ]
    process.exitCode = undefined
    Object.defineProperty(process.stdin, "isTTY", { configurable: true, value: true })
    Object.defineProperty(process.stdout, "isTTY", { configurable: true, value: true })
    const entry = await import("./entry/index.ts")
    const session = await import("./session/index.ts")
    const wizard = await import("./wizard/index.ts")
    const pull = await import("../azure/install/shared-inputs/pull/index.ts")
    vi.spyOn(entry, "selectInstallerEntry").mockResolvedValue({
      action: "resume",
      path,
      existing: saved,
    })
    vi.spyOn(entry, "validateInstallerEntry").mockResolvedValue()
    vi.spyOn(session, "openSession").mockResolvedValue({ close: async () => undefined } as never)
    const load = vi.spyOn(pull, "pullSharedInputs").mockResolvedValue({ config: published })
    const resumed = vi.spyOn(wizard, "runWizard").mockResolvedValue("Resumed.")
    vi.spyOn(console, "log").mockImplementation(() => undefined)
    vi.spyOn(console, "error").mockImplementation(() => undefined)

    await import("./index.tsx")

    expect(load).toHaveBeenCalledWith(expect.anything(), { path })
    expect(resumed).toHaveBeenCalledWith(
      expect.objectContaining({ entryAction: "resume", existing: published }),
    )
  } finally {
    process.argv = argv
    process.exitCode = exitCode
    if (stdinTTY) Object.defineProperty(process.stdin, "isTTY", stdinTTY)
    else Reflect.deleteProperty(process.stdin, "isTTY")
    if (stdoutTTY) Object.defineProperty(process.stdout, "isTTY", stdoutTTY)
    else Reflect.deleteProperty(process.stdout, "isTTY")
    vi.restoreAllMocks()
    await rm(directory, { recursive: true, force: true })
  }
})

it("deploys unattended from shared inputs when only the installation and subscription are named", async () => {
  vi.resetModules()
  const directory = resolve(`.installer-cli-target-test-${randomUUID()}`)
  await mkdir(directory, { mode: 0o700 })
  const path = join(directory, "missing.json")
  const argv = process.argv
  const exitCode = process.exitCode
  const shared = {
    version: 1 as const,
    cloud: "azure" as const,
    name: "test-hub",
    owner: "test-team",
    azure: {
      subscriptionId: "00000000-0000-0000-0000-000000000001",
      tenantId: "00000000-0000-0000-0000-000000000002",
      location: "eastus2",
      resourceGroup: "test-hub-group",
    },
  }
  try {
    process.argv = [
      process.execPath,
      resolve("installer/index.tsx"),
      "--config",
      path,
      "--subscription",
      shared.azure.subscriptionId,
      "--installation",
      shared.name,
      "--non-interactive",
      "--approve-deployment",
    ]
    process.exitCode = undefined
    const preflight = await import("../azure/install/preflight/index.ts")
    const pull = await import("../azure/install/shared-inputs/pull/index.ts")
    const install = await import("../azure/install/index.ts")
    const summary = await import("./deployment-summary/index.ts")
    vi.spyOn(preflight, "azurePreflight").mockResolvedValue([])
    const load = vi.spyOn(pull, "pullSharedInputs").mockResolvedValue({ config: shared })
    const deploy = vi.spyOn(install, "installAzure").mockResolvedValue({} as never)
    vi.spyOn(summary, "formatDeploymentSummary").mockReturnValue("Deployed.")
    vi.spyOn(console, "log").mockImplementation(() => undefined)
    vi.spyOn(console, "error").mockImplementation(() => undefined)

    await import("./index.tsx")

    expect(process.exitCode ?? 0).toBe(0)
    expect(load).toHaveBeenCalledWith(expect.anything(), {
      path,
      target: { name: shared.name, subscriptionId: shared.azure.subscriptionId },
    })
    expect(deploy).toHaveBeenCalledWith(shared, expect.anything())
  } finally {
    process.argv = argv
    process.exitCode = exitCode
    vi.restoreAllMocks()
    await rm(directory, { recursive: true, force: true })
  }
})
