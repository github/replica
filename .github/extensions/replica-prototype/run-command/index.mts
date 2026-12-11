import { execFile } from "node:child_process"
import { promisify } from "node:util"

import { readErrorCode } from "../read-error-code/index.mjs"

const execFileAsync = promisify(execFile)
const defaultTimeoutMs = 10_000

export type CommandResult =
  | { ok: true; stdout: string }
  | {
      ok: false
      error: string
      exitCode?: string | number | null
      stdout?: string
      stderr?: string
      termination?: string
    }

export async function runCommand(
  command: string,
  args: string[],
  cwd?: string,
  options: { env?: NodeJS.ProcessEnv; timeout?: number } = {},
): Promise<CommandResult> {
  const timeout = options.timeout ?? defaultTimeoutMs
  try {
    const { stdout } = await execFileAsync(command, args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
      timeout,
      windowsHide: true,
      env: options.env,
    })
    return { ok: true, stdout }
  } catch (error) {
    if (readErrorCode(error) === "ENOENT") {
      return { ok: false, error: `${command} is not installed.` }
    }

    const stdout =
      typeof error === "object" &&
      error !== null &&
      "stdout" in error &&
      typeof error.stdout === "string"
        ? error.stdout
        : ""
    const stderr =
      typeof error === "object" &&
      error !== null &&
      "stderr" in error &&
      typeof error.stderr === "string"
        ? error.stderr
        : ""
    const detail = stderr.trim()
      ? stderr.trim()
      : error instanceof Error
        ? error.message
        : String(error)
    const exitCode = readErrorCode(error)
    let termination: string | undefined
    if (exitCode === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" && error instanceof Error) {
      termination = error.message
    } else if (typeof error === "object" && error !== null) {
      // execFile sets killed only when it ends the child itself; a child that
      // handles the timeout signal can still exit with its own code.
      if ("killed" in error && error.killed === true) termination = `timed out after ${timeout} ms`
      else if (exitCode === null && "signal" in error && typeof error.signal === "string")
        termination = `terminated by ${error.signal}`
    }
    return {
      ok: false,
      error: detail,
      exitCode,
      stdout,
      stderr,
      ...(termination ? { termination } : {}),
    }
  }
}
