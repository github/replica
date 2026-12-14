import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { isAbsolute, resolve } from "node:path"
import { privateDirectory } from "../../private-files/index.ts"
import { windowsPowerShell } from "../../windows-powershell/index.ts"
import { CommandLaunchError, type resolveInvocation } from "../invocation/index.ts"
import { quoteWindowsArgument } from "../windows-argument/index.ts"

let script: string | undefined

export const windowsCleanupFailed = 0xe0550001
export const windowsForcedStop = 0xe0550002

const value = (env: NodeJS.ProcessEnv, name: string) =>
  Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1]

export async function windowsJobTemp(env: NodeJS.ProcessEnv) {
  const directory = value(env, "TMP") || value(env, "TEMP") || tmpdir()
  const message =
    "Use a private local NTFS temporary directory before running the Windows command helper."
  try {
    if (isAbsolute(directory) && (await privateDirectory(directory, { create: false })))
      return directory
  } catch (error) {
    throw new CommandLaunchError(message, { cause: error })
  }
  throw new CommandLaunchError(message)
}

export function startWindowsJob(
  invocation: ReturnType<typeof resolveInvocation>,
  temp: string,
  directory?: string,
) {
  const { executable, args, env } = invocation
  script ??= readFileSync(new URL("./job.ps1", import.meta.url), "utf8")
  const helper = windowsPowerShell(script)
  const childEnv = Object.fromEntries(
    Object.entries(env).filter(
      ([key]) =>
        !["SYSTEMROOT", "WINDIR", "PSMODULEPATH", "TEMP", "TMP"].includes(key.toUpperCase()) &&
        !key.toUpperCase().startsWith("REPLICA_WINDOWS_JOB_"),
    ),
  )
  return spawn(helper.executable, helper.args, {
    cwd: helper.cwd,
    env: {
      ...childEnv,
      SystemRoot: helper.env.SystemRoot,
      WINDIR: helper.env.WINDIR,
      PSModulePath: helper.env.PSModulePath,
      TEMP: temp,
      TMP: temp,
      REPLICA_WINDOWS_JOB_PROGRAM: executable,
      REPLICA_WINDOWS_JOB_COMMAND_LINE: [executable, ...args].map(quoteWindowsArgument).join(" "),
      REPLICA_WINDOWS_JOB_DIRECTORY: resolve(directory ?? process.cwd()),
      REPLICA_WINDOWS_JOB_MODULE_PATH: value(env, "PSMODULEPATH"),
      REPLICA_WINDOWS_JOB_TEMP: value(env, "TEMP"),
      REPLICA_WINDOWS_JOB_TMP: value(env, "TMP"),
    },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  })
}
