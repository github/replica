import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { windowsPowerShell } from "../../windows-powershell/index.ts"

let script: string | undefined
let verifier: ReturnType<typeof launchVerifier> | undefined
let queue = Promise.resolve()

function launchVerifier() {
  script ??= readFileSync(new URL("./private-path.ps1", import.meta.url), "utf8")
  const helper = windowsPowerShell(script)
  const child = spawn(helper.executable, helper.args, {
    cwd: helper.cwd,
    env: helper.env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  })
  let pending:
    { resolve(code: number): void; reject(error: Error): void; timeout: NodeJS.Timeout } | undefined
  let idle: NodeJS.Timeout | undefined
  let response = ""
  let stopped = false
  function stop(failed: boolean) {
    if (stopped) return
    stopped = true
    if (verifier === worker) verifier = undefined
    clearTimeout(idle)
    if (pending) {
      clearTimeout(pending.timeout)
      pending.reject(new Error("The Windows ACL verifier did not confirm the requested path."))
      pending = undefined
    }
    if (failed) child.kill()
    child.stdin.destroy()
    child.stdout.destroy()
  }
  const worker = {
    check(request: string) {
      clearTimeout(idle)
      return new Promise<number>((resolve, reject) => {
        pending = { resolve, reject, timeout: setTimeout(() => stop(true), 15_000) }
        child.stdin.write(request)
      })
    },
  }
  child.on("error", () => stop(true))
  child.stdin.on("error", () => stop(true))
  child.stdout.on("error", () => stop(true))
  child.once("close", () => stop(false))
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    response += chunk
    if (!pending || !/^[0-3]\r?\n?$/.test(response)) return stop(true)
    if (!response.endsWith("\n")) return
    const request = pending
    pending = undefined
    clearTimeout(request.timeout)
    request.resolve(Number(response))
    response = ""
    idle = setTimeout(() => stop(false), 500)
  })
  return worker
}

export async function windowsPrivatePath(path: string, kind: "directory" | "file", create = false) {
  const request = `${Buffer.from(path, "utf16le").toString("base64")}|${kind}|${create ? 1 : 0}\n`
  // Keep requests in order so entry discovery does not start a helper for every saved path.
  const result = queue.then(() => {
    verifier ??= launchVerifier()
    return verifier.check(request)
  })
  queue = result.then(
    () => {},
    () => {},
  )
  const unverified = `Setup could not verify Windows ${kind} permissions: ${path}. Check access and Windows PowerShell policy.`
  const code = await result.catch((cause: unknown) => {
    throw new Error(unverified, { cause })
  })
  if (code === 0) return true
  if (code === 2) return false
  if (code === 3)
    throw new Error(
      `Setup requires a private Windows ${kind} on a local NTFS drive with trusted parent directories: ${path}. Existing paths were not changed.`,
    )
  throw new Error(unverified)
}
