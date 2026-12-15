import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"

export async function readFlowRevision(cwd: string) {
  const execute = promisify(execFile)
  async function git(...args: string[]) {
    return (await execute("git", args, { cwd, maxBuffer: 20 * 1024 * 1024 })).stdout
  }
  const root = (await git("rev-parse", "--show-toplevel")).trim()
  const commit = (await git("rev-parse", "HEAD")).trim()
  const status = await git("status", "--porcelain", "--untracked-files=all")
  const hash = createHash("sha256").update(commit).update(status)
  hash.update(await git("diff", "--binary", "HEAD"))
  for (const name of (
    await git("ls-files", "--others", "--exclude-standard", "--full-name", "-z")
  ).split("\0")) {
    if (name) hash.update(name).update(await readFile(join(root, name)))
  }
  return { commit, dirty: status.length > 0, fingerprint: hash.digest("hex") }
}
