import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { homedir } from "node:os"
import { delimiter, join } from "node:path"
import { setTimeout } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it, vi } from "vitest"

import { terraformRecoveryCommand } from "../terraform/recovery-command/index.ts"
import { execToolSync } from "./command/exec-sync/index.ts"
import { CommandExecutionError, CommandStopError, runCommand } from "./command/index.ts"
import { resolveInvocation } from "./command/invocation/index.ts"
import { startWindowsJob } from "./command/windows-job/index.ts"
import { privateDirectory, readPrivateFile, writePrivateFile } from "./private-files/index.ts"

const startupTimeout = 25_000
const cancellationTimeout = 10_000
const cancellationTestTimeout = 60_000
const interruptFixture = fileURLToPath(
  new URL("./windows-test-fixtures/command-interrupt.mjs", import.meta.url),
)
const commandTreeFixture = fileURLToPath(
  new URL("./windows-test-fixtures/command-tree.mjs", import.meta.url),
)

function icacls(...args: string[]): string {
  return execFileSync("icacls.exe", args, { encoding: "utf8", windowsHide: true, timeout: 5000 })
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false
    throw error
  }
}

async function fixturePid(directory: string, role: string): Promise<number> {
  const pid = Number(await readFile(join(directory, `${role}.pid`), "utf8"))
  if (!Number.isSafeInteger(pid) || pid <= 0)
    throw new Error(`The ${role} fixture reported an invalid PID.`)
  return pid
}

async function finishWithin<T>(pending: Promise<T>, timeout: number, message: string): Promise<T> {
  const deadline = new AbortController()
  try {
    return await Promise.race([
      pending,
      setTimeout(timeout, undefined, { signal: deadline.signal }).then(() => {
        throw new Error(message)
      }),
    ])
  } finally {
    deadline.abort()
  }
}

function waitForCancellation(pending: Promise<unknown>) {
  return finishWithin(
    pending,
    cancellationTimeout,
    "Windows command cancellation did not finish within 10 seconds.",
  )
}

function runInterruptFixture(directory: string, signal: AbortSignal) {
  return runCommand(process.execPath, [interruptFixture, directory], {
    signal,
    env: { TEMP: directory, TMP: directory },
  })
}

describe.skipIf(process.platform !== "win32")("native Windows installer", () => {
  const directories: string[] = []

  async function sandbox(): Promise<string> {
    const directory = await mkdtemp(join(homedir(), ".replica installer Windows test-"))
    directories.push(directory)
    return directory
  }

  afterEach(async () => {
    for (const directory of directories.splice(0))
      await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  })

  it("passes a quoted JSON query intact to the installed Azure CLI in both launch paths", async () => {
    const cwd = await sandbox()
    try {
      execFileSync("where.exe", ["az.cmd"], { cwd, windowsHide: true, timeout: 5000 })
    } catch (error) {
      throw new Error("The native Windows installer test requires the Azure CLI az.cmd on PATH.", {
        cause: error,
      })
    }

    const marker = 'Replica "quoted" café C:\\sample\\'
    const query = `{version: "azure-cli", marker: \`${JSON.stringify(marker)}\`}`
    const args = ["version", "--output", "json", "--query", query]
    const env = {
      AZURE_CONFIG_DIR: join(cwd, "Azure CLI config"),
      AZURE_CORE_COLLECT_TELEMETRY: "no",
      TEMP: cwd,
      TMP: cwd,
    }
    const asyncOutput = await runCommand("az", args, {
      cwd,
      env,
      signal: AbortSignal.timeout(40_000),
    })
    const syncOutput = execToolSync("az", args, {
      cwd,
      env,
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
    })

    const expected = { version: expect.stringMatching(/^\d+\.\d+/), marker }
    expect({ async: JSON.parse(asyncOutput), sync: JSON.parse(syncOutput) }).toEqual({
      async: expected,
      sync: expected,
    })
  }, 90_000)

  it("reports an unrecognized Azure CLI launcher instead of using a shell fallback", async () => {
    const bin = join(await sandbox(), "wbin")
    await mkdir(bin)
    await writeFile(join(bin, "az.cmd"), "@echo unexpected batch wrapper\r\n")

    await expect(runCommand("az", ["version"], { env: { Path: bin } })).rejects.toThrow(
      /official Azure CLI for Windows/,
    )
  })

  it("uses a later native executable when the first PATH candidate cannot be inspected", async () => {
    const cwd = await sandbox()
    const first = join(cwd, "unreadable bin")
    const later = join(cwd, "native bin")
    await mkdir(first)
    await mkdir(later)
    const tool = "replica-path-fixture"
    const unreadable = join(first, `${tool}.exe`)
    await writeFile(unreadable, "")
    await writeFile(join(first, `${tool}.cmd`), "@echo unexpected batch wrapper\r\n")
    await copyFile(process.execPath, join(later, `${tool}.exe`))

    const everyone = "*S-1-1-0"
    try {
      icacls(unreadable, "/deny", `${everyone}:(RA)`)
      // Windows can otherwise obtain the file's metadata from a directory listing.
      icacls(first, "/deny", `${everyone}:(RD)`)
      await expect(stat(unreadable)).rejects.toMatchObject({
        code: expect.stringMatching(/^E(ACCES|PERM)$/),
      })

      const marker = "native PATH fixture"
      const output = execToolSync(tool, ["-p", "process.argv[1]", "--", marker], {
        cwd,
        env: { Path: [first, later].join(delimiter), PATHEXT: ".CMD;.EXE" },
        encoding: "utf8",
        timeout: 10_000,
        windowsHide: true,
      })
      expect(output.trim()).toBe(marker)
    } finally {
      icacls(first, "/remove:d", everyone)
      icacls(unreadable, "/remove:d", everyone)
    }
  })

  it("preserves a keyed Terraform recovery address without changing the PowerShell environment", async () => {
    const cwd = await sandbox()
    const directory = join(cwd, "Terraform's working directory")
    const dataDirectory = join(cwd, "Terraform's data directory")
    const parentDataDirectory = join(cwd, "parent data directory")
    await mkdir(directory)
    await mkdir(dataDirectory)
    const args = ["import", 'azurerm_role_assignment.example["reader"]', "example-resource-id"]
    const source = fileURLToPath(
      new URL("./windows-test-fixtures/terraform-args.cs", import.meta.url),
    )
    const script = `
      $ErrorActionPreference = 'Stop'
      $ProgressPreference = 'SilentlyContinue'
      Add-Type -LiteralPath $env:REPLICA_TEST_SOURCE -OutputAssembly $env:REPLICA_TEST_EXE -OutputType ConsoleApplication
      $env:Path = $env:REPLICA_TEST_BIN
      ${terraformRecoveryCommand(directory, dataDirectory, args)}
      [Console]::WriteLine($env:TF_DATA_DIR)
    `
    const output = execFileSync(
      "powershell.exe",
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      {
        cwd,
        env: {
          ...process.env,
          REPLICA_TEST_SOURCE: source,
          REPLICA_TEST_EXE: join(cwd, "terraform.exe"),
          REPLICA_TEST_BIN: cwd,
          TF_DATA_DIR: parentDataDirectory,
          TEMP: cwd,
          TMP: cwd,
        },
        encoding: "utf8",
        timeout: 20_000,
        windowsHide: true,
      },
    )
    expect(output.trimEnd().split(/\r?\n/)).toEqual([
      dataDirectory,
      directory,
      ...args,
      parentDataDirectory,
    ])
  })

  it("creates a private directory and reopens its saved and updated file", async () => {
    const directory = join(await sandbox(), "new private workspace")
    const filename = join(directory, "installation.json")
    const draft = '{"stage":"draft"}\n'
    const updated = '{"stage":"configured"}\n'

    expect(await privateDirectory(directory)).toBe(true)
    await writePrivateFile(filename, draft, { exclusive: true })
    expect(await readPrivateFile(filename, { createDirectory: false })).toBe(draft)

    await writePrivateFile(filename, updated)
    expect(await readPrivateFile(filename, { createDirectory: false })).toBe(updated)
    expect(await readFile(filename, "utf8")).toBe(updated)
  })

  it("reads or explicitly refuses an existing long-path file rather than reporting it missing", async () => {
    const directory = join(await sandbox(), "private workspace")
    const filename = join(directory, `${"a".repeat(240)}.json`)
    const existing = '{"stage":"keep"}\n'
    await privateDirectory(directory)
    await writeFile(filename, existing)
    expect(await readFile(filename, "utf8")).toBe(existing)

    const result = await readPrivateFile(filename, { createDirectory: false }).catch(
      (error: unknown) => error,
    )
    if (result instanceof Error) {
      expect(result.message).toMatch(/could not verify|requires a private Windows|long paths?/i)
    } else {
      expect(result).toBe(existing)
    }
  })

  it.each(["directory", "file"] as const)(
    "refuses an existing %s that grants other users read access without changing it",
    async (kind) => {
      const directory = join(await sandbox(), "private workspace")
      const filename = join(directory, "installation.json")
      const existing = '{"stage":"keep"}\n'
      await privateDirectory(directory)
      await writeFile(filename, existing)
      expect(await readPrivateFile(filename)).toBe(existing)

      const shared = kind === "directory" ? directory : filename
      const privateAcl = icacls(shared)
      icacls(shared, "/grant", "*S-1-1-0:(R)")
      const sharedAcl = icacls(shared)
      if (sharedAcl === privateAcl)
        throw new Error("The Everyone read grant did not change the ACL.")

      if (kind === "directory") await expect(privateDirectory(directory)).rejects.toThrow()
      await expect(readPrivateFile(filename)).rejects.toThrow()
      await expect(writePrivateFile(filename, "replacement")).rejects.toThrow()
      expect(await readFile(filename, "utf8")).toBe(existing)
      expect(icacls(shared) === sharedAcl, "The refused path's permissions changed").toBe(true)
    },
  )

  it("refuses a directory junction without altering its private target", async () => {
    const root = await sandbox()
    const target = join(root, "private workspace")
    const redirected = join(root, "redirected workspace")
    const filename = join(target, "installation.json")
    const redirectedFile = join(redirected, "installation.json")
    const existing = '{"stage":"keep"}\n'
    await privateDirectory(target)
    await writeFile(filename, existing)
    expect(await readPrivateFile(filename)).toBe(existing)
    await symlink(target, redirected, "junction")
    const destination = await readlink(redirected)
    const permissions = [icacls(target), icacls(filename)]

    await expect(privateDirectory(redirected)).rejects.toThrow()
    await expect(readPrivateFile(redirectedFile)).rejects.toThrow()
    await expect(writePrivateFile(redirectedFile, "replacement")).rejects.toThrow()
    expect(await readlink(redirected)).toBe(destination)
    expect(await readFile(filename, "utf8")).toBe(existing)
    expect(
      icacls(target) === permissions[0] && icacls(filename) === permissions[1],
      "The junction target's permissions changed",
    ).toBe(true)
  })

  it("cancels before Windows command startup without running the executable", async () => {
    const directory = await sandbox()
    const abort = new AbortController()
    const pending = runInterruptFixture(directory, abort.signal)
    abort.abort()

    await expect(pending).rejects.toMatchObject({ name: "CommandExecutionError", aborted: true })
    await expect(access(join(directory, "ready"))).rejects.toMatchObject({ code: "ENOENT" })
  })

  it(
    "does not start the executable when the ready Windows helper receives no acknowledgement",
    async () => {
      const directory = await sandbox()
      const temp = join(directory, "private helper temp")
      await privateDirectory(temp)
      const invocation = resolveInvocation(process.execPath, [interruptFixture, directory], {
        TEMP: temp,
        TMP: temp,
      })
      const helper = startWindowsJob(invocation, temp, directory)
      const closed = once(helper, "close")
      helper.stderr.resume()
      let exitCode: number | null

      try {
        const [ready] = await finishWithin(
          Promise.race([
            once(helper.stdout, "data"),
            closed.then(([code]) => {
              throw new Error(`The Windows command helper exited before its ready byte (${code}).`)
            }),
          ]),
          startupTimeout,
          "The Windows command helper did not report readiness.",
        )
        expect(ready).toEqual(Buffer.of(1))
      } finally {
        helper.stdin.destroy()
        try {
          const [code] = await finishWithin(
            closed,
            cancellationTimeout,
            "The Windows command helper did not close after losing its control pipe.",
          )
          exitCode = code
        } catch (error) {
          helper.kill()
          await finishWithin(closed, 5000, "The terminated Windows command helper did not close.")
          throw error
        }
      }

      await expect(access(join(directory, "ready"))).rejects.toMatchObject({ code: "ENOENT" })
      expect(exitCode).toBe(130)
    },
    cancellationTestTimeout,
  )

  it(
    "lets a running Windows command respond to Ctrl+Break before termination",
    async () => {
      const directory = await sandbox()
      const abort = new AbortController()
      const pending = runInterruptFixture(directory, abort.signal).catch((error: unknown) => error)
      try {
        await vi.waitFor(() => access(join(directory, "ready")), { timeout: startupTimeout })
        abort.abort()
        expect(await waitForCancellation(pending)).toMatchObject({
          name: "CommandExecutionError",
          aborted: true,
        })
        expect(await readFile(join(directory, "interrupted"), "utf8")).toBe("SIGBREAK")
      } finally {
        abort.abort()
        await pending
      }
    },
    cancellationTestTimeout,
  )

  it(
    "awaits cancellation of an orphaned grandchild without stopping an unrelated process",
    async () => {
      const directory = await sandbox()
      const keepAlive = join(directory, "keep-alive")
      await writeFile(keepAlive, "")
      const abort = new AbortController()
      const pending = runCommand(process.execPath, [commandTreeFixture, "command", directory], {
        signal: abort.signal,
        label: "Synthetic Windows process tree",
        env: { TEMP: directory, TMP: directory },
      }).catch((error: unknown) => error)
      const unrelated = spawn(process.execPath, [commandTreeFixture, "unrelated", directory], {
        stdio: "ignore",
        windowsHide: true,
      })
      const unrelatedExited = once(unrelated, "exit").catch((error: unknown) => error)
      let pids: [number, number, number] | undefined

      try {
        pids = await vi
          .waitFor(
            () =>
              Promise.all([
                fixturePid(directory, "command"),
                fixturePid(directory, "grandchild"),
                fixturePid(directory, "unrelated"),
              ]),
            { timeout: startupTimeout },
          )
          .catch((error: unknown) => {
            throw new Error("The Windows cancellation fixtures did not report readiness.", {
              cause: error,
            })
          })
        const [commandPid, grandchildPid, unrelatedPid] = pids
        expect(pids.map(isRunning), "Every fixture must be alive before cancellation").toEqual([
          true,
          true,
          true,
        ])

        abort.abort()
        const failure = await waitForCancellation(pending)

        expect(failure).toBeInstanceOf(CommandExecutionError)
        expect(failure).toMatchObject({ aborted: true })
        expect(isRunning(commandPid), "The cancelled command is still running").toBe(false)
        expect(isRunning(grandchildPid), "The orphaned grandchild is still running").toBe(false)
        expect(isRunning(unrelatedPid), "Cancellation stopped the unrelated process").toBe(true)
      } finally {
        abort.abort()
        await rm(keepAlive, { force: true })
        await Promise.all([pending, unrelatedExited])
        const started = pids
        if (started)
          await vi.waitFor(() => expect(started.every((pid) => !isRunning(pid))).toBe(true), {
            timeout: 3000,
          })
      }
    },
    cancellationTestTimeout,
  )

  it(
    "reports a forced stop when a Windows command exits with a detached descendant still running",
    async () => {
      const directory = await sandbox()
      const keepAlive = join(directory, "keep-alive")
      const keepLeaderAlive = join(directory, "keep-leader-alive")
      await Promise.all([writeFile(keepAlive, ""), writeFile(keepLeaderAlive, "")])
      const cleanup = new AbortController()
      const pending = runCommand(
        process.execPath,
        [commandTreeFixture, "command", directory, "7"],
        {
          signal: cleanup.signal,
          label: "Synthetic Windows process tree",
          env: { TEMP: directory, TMP: directory },
        },
      ).catch((error: unknown) => error)
      let completed = false

      try {
        const [leader, descendant] = await vi.waitFor(
          () =>
            Promise.all([fixturePid(directory, "command"), fixturePid(directory, "grandchild")]),
          { timeout: startupTimeout },
        )
        expect(
          [leader, descendant].map(isRunning),
          "Both fixtures must be alive before exit",
        ).toEqual([true, true])

        await rm(keepLeaderAlive)
        const failure = await finishWithin(
          pending,
          cancellationTimeout,
          "The Windows command did not finish cleanup after its leader exited.",
        )
        completed = true
        expect(isRunning(descendant), "The detached descendant is still running").toBe(false)
        expect(failure).toBeInstanceOf(CommandStopError)
        expect(failure).toMatchObject({
          aborted: true,
          message: expect.stringMatching(/\bforcibly stopped\b/i),
        })
      } finally {
        if (!completed) cleanup.abort()
        await Promise.all([rm(keepAlive, { force: true }), rm(keepLeaderAlive, { force: true })])
        await finishWithin(pending, 12_000, "The Windows process tree fixture did not stop.")
      }
    },
    cancellationTestTimeout,
  )
})
