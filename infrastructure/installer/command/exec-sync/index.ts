import childProcess, { type ExecFileSyncOptionsWithStringEncoding } from "node:child_process"
import { resolveInvocation } from "../invocation/index.ts"

export function execToolSync(
  program: string,
  args: string[],
  options: ExecFileSyncOptionsWithStringEncoding,
): string {
  if (process.platform !== "win32") return childProcess.execFileSync(program, args, options)
  const { executable, args: argv, env } = resolveInvocation(program, args, options.env)
  return childProcess.execFileSync(executable, argv, { ...options, env })
}
