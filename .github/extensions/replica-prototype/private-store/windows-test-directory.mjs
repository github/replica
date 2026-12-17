import { execFile } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"

const execute = promisify(execFile)

export async function setWindowsAcl(target, ...options) {
  await execute("icacls.exe", [target, ...options], { windowsHide: true })
}

export async function createWindowsTestDirectory(t) {
  const directory = await mkdtemp(path.join(homedir(), "replica-private-store-test-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const { stdout } = await execute(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
    ],
    { windowsHide: true },
  )
  const user = `*${stdout.trim()}`
  const trusted = [user, "*S-1-5-18", "*S-1-5-32-544"]
  await setWindowsAcl(directory, "/grant", ...trusted.map((sid) => `${sid}:(OI)(CI)F`))
  await setWindowsAcl(directory, "/inheritance:r")
  return { directory, user }
}
