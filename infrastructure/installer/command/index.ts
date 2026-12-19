import { spawn, type ChildProcessByStdio } from "node:child_process"
import type { Readable, Writable } from "node:stream"
import { stripVTControlCharacters } from "node:util"

import type { RunCommand } from "../types.ts"
import { describeCommand } from "./describe/index.ts"
import { CommandLaunchError, resolveInvocation } from "./invocation/index.ts"
import {
  startWindowsJob,
  windowsCleanupFailed,
  windowsForcedStop,
  windowsJobTemp,
} from "./windows-job/index.ts"

export class CommandExecutionError extends Error {
  readonly aborted: boolean
  readonly exitCode: number | undefined
  #details: string | undefined

  constructor(message: string, aborted = false, exitCode?: number, details?: string) {
    super(message)
    this.name = "CommandExecutionError"
    this.aborted = aborted
    this.exitCode = exitCode
    this.#details = details
  }

  details(): string | undefined {
    return this.#details
  }
}

export class CommandStopError extends CommandExecutionError {
  constructor(operation: string, reason: "forced" | "unconfirmed" | "output-limit") {
    const outcome = {
      forced: "was forcibly stopped",
      unconfirmed: "failed to confirm process cleanup",
      "output-limit": "was stopped after reaching the output limit",
    }[reason]
    // An interruption is not a normal command failure that can be replanned or retried.
    super(
      `${operation}: ${outcome}. Before retrying, verify that the owned command and its descendants have stopped, then reconcile any partial changes, Terraform state, and held locks.`,
      true,
    )
  }
}

export const runCommand: RunCommand = async (executable, args, options = {}) => {
  options.signal?.throwIfAborted()
  const operation = options.label ?? describeCommand(executable, args).label
  const windows = process.platform === "win32"
  const couldNotLaunch = (error?: unknown) =>
    new CommandExecutionError(
      `${operation} could not start. ${error instanceof CommandLaunchError ? error.message : windows ? "Check the tool, working directory, and Windows PowerShell policy." : "Check the tool installation and permissions."}`,
      options.signal?.aborted,
    )
  let invocation
  let temp: string | undefined
  try {
    invocation = resolveInvocation(executable, args, options.env)
    if (windows) temp = await windowsJobTemp(invocation.env)
  } catch (error) {
    throw couldNotLaunch(error)
  }
  if (options.signal?.aborted)
    throw new CommandExecutionError(`${operation} was cancelled before launch.`, true)
  return new Promise((resolve, reject) => {
    let child: ChildProcessByStdio<Writable | null, Readable, Readable>
    try {
      child = temp
        ? startWindowsJob(invocation, temp, options.cwd)
        : spawn(invocation.executable, invocation.args, {
            cwd: options.cwd,
            env: invocation.env,
            stdio: ["ignore", "pipe", "pipe"],
            detached: true,
          })
    } catch (error) {
      reject(couldNotLaunch(error))
      return
    }
    const chunks: Buffer[] = []
    // Within the 64 KiB bound, keep the start and the end: tools such as Docker report their final error last.
    const diagnostics: Buffer[] = []
    const headLimit = 48 * 1024
    const tailLimit = 16 * 1024
    let diagnosticBytes = 0
    let diagnosticTail = Buffer.alloc(0)
    let diagnosticTruncated = false
    let bytes = 0
    let exceeded = false
    let termination: Promise<void> | undefined
    let ready = !windows
    let couldNotStart = false
    let windowsKill: ReturnType<typeof setTimeout> | undefined
    let windowsDeadline: ReturnType<typeof setTimeout> | undefined
    let windowsForced = false
    function signalChild(signal: NodeJS.Signals) {
      try {
        if (child.pid) process.kill(-child.pid, signal)
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error
      }
    }
    function failCleanup() {
      reject(new CommandStopError(operation, "unconfirmed"))
    }
    const terminate = () => {
      if (termination) return
      termination = (async () => {
        if (windows) {
          child.stdin?.destroy()
          windowsKill = setTimeout(() => {
            // Killing a stalled helper closes the job handle, but does not confirm cleanup.
            windowsForced = true
            try {
              child.kill()
            } catch {
              failCleanup()
            }
          }, 8000)
          windowsDeadline = setTimeout(failCleanup, 10_000)
          return
        }
        const alive = () => {
          if (!child.pid) return false
          try {
            process.kill(-child.pid, 0)
            return true
          } catch (error) {
            if (error instanceof Error && "code" in error && error.code === "ESRCH") return false
            throw error
          }
        }
        signalChild("SIGTERM")
        const deadline = performance.now() + 5_000
        while (alive() && performance.now() < deadline)
          await new Promise((resolve) => setTimeout(resolve, 25))
        if (alive()) {
          signalChild("SIGKILL")
          const killed = performance.now() + 1_000
          while (alive() && performance.now() < killed)
            await new Promise((resolve) => setTimeout(resolve, 25))
        }
      })()
      termination.catch(failCleanup)
    }
    options.signal?.addEventListener("abort", terminate, { once: true })
    child.stdin?.on("error", () => {
      if (!termination) {
        couldNotStart = true
        terminate()
      }
    })
    child.stdout.on("data", (chunk: Buffer) => {
      if (!ready) {
        if (chunk[0] !== 1) {
          couldNotStart = true
          terminate()
          return
        }
        ready = true
        if (!termination) child.stdin?.write(Buffer.of(1))
        chunk = chunk.subarray(1)
      }
      bytes += chunk.length
      if (bytes > 32 * 1024 * 1024) {
        exceeded = true
        terminate()
      } else {
        chunks.push(chunk)
      }
    })
    child.stderr.on("data", (chunk: Buffer) => {
      const remaining = headLimit - diagnosticBytes
      if (remaining > 0) {
        const kept = chunk.subarray(0, remaining)
        diagnostics.push(kept)
        diagnosticBytes += kept.length
        chunk = chunk.subarray(kept.length)
      }
      if (!chunk.length) return
      diagnosticTail = Buffer.concat([diagnosticTail, chunk])
      if (diagnosticTail.length > tailLimit) {
        diagnosticTruncated = true
        diagnosticTail = diagnosticTail.subarray(diagnosticTail.length - tailLimit)
      }
    })
    child.on("error", () => {
      couldNotStart = true
    })
    child.on("close", async (code) => {
      clearTimeout(windowsKill)
      clearTimeout(windowsDeadline)
      try {
        await termination
      } catch {
        failCleanup()
        return
      } finally {
        options.signal?.removeEventListener("abort", terminate)
      }
      if (
        windows &&
        ((code !== null && code >>> 0 === windowsCleanupFailed) ||
          (ready && (windowsForced || code === null)))
      ) {
        failCleanup()
        return
      }
      if (windows && ((code !== null && code >>> 0 === windowsForcedStop) || exceeded)) {
        reject(new CommandStopError(operation, exceeded ? "output-limit" : "forced"))
        return
      }
      if (couldNotStart || (!ready && !options.signal?.aborted)) {
        reject(couldNotLaunch())
        return
      }
      if (code !== 0 || exceeded || options.signal?.aborted) {
        const reason = options.signal?.aborted
          ? "cancelled"
          : exceeded
            ? "output limit exceeded"
            : code === null
              ? "process terminated"
              : `exit code ${code}`
        const clean = (bytes: Buffer) =>
          stripVTControlCharacters(bytes.toString("utf8"))
            .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
            .trim()
        const detail = diagnosticTruncated
          ? `${clean(Buffer.concat(diagnostics))}\nError details truncated after 64 KiB. The last 16 KiB follow.\n${clean(diagnosticTail)}`
          : clean(Buffer.concat([...diagnostics, diagnosticTail]))
        reject(
          new CommandExecutionError(
            `${operation} failed (${reason}).`,
            options.signal?.aborted,
            code ?? undefined,
            detail || "The command returned no error details.",
          ),
        )
      } else {
        options.onStderr?.(
          stripVTControlCharacters(Buffer.concat([...diagnostics, diagnosticTail]).toString("utf8"))
            .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
            .trim(),
        )
        resolve(Buffer.concat(chunks).toString("utf8").trim())
      }
    })
  })
}
