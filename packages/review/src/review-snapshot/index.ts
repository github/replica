import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { gitSettings, runGit } from "../git/index.ts"

// Git's empty tree, which has no .gitattributes file.
const emptyTree = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"

export interface Snapshot {
  // The repository the reviewer reads, with no Git history.
  root: string
  // A sibling folder for the Copilot runtime's own state.
  scratch: string
  remove: () => Promise<void>
}

// Extracts a commit's or tree's files without its .git folder, so a reviewer can't read history.
// By default, Git reads export attributes from the archived tree itself, so a change could hide
// or rewrite its own files. Git 2.41 and later read them from the empty tree instead. Older Git
// ignores that setting and reads them from the working folder, which keeps every file as
// committed only when that folder is empty, as it is in GitHub Actions.
async function extract(repository: string, base: string, root: string) {
  const args = ["-C", repository, "archive", "--worktree-attributes", "--format=tar", base]
  const archive = spawn("git", args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...gitSettings, GIT_ATTR_SOURCE: emptyTree },
  })
  const tar = spawn("tar", ["-x", "-C", root], { stdio: ["pipe", "ignore", "pipe"] })
  const errors: string[] = []
  archive.stderr.on("data", (chunk) => errors.push(String(chunk)))
  tar.stderr.on("data", (chunk) => errors.push(String(chunk)))
  // tar exiting early closes the pipe; the exit codes report it.
  tar.stdin.on("error", () => {})
  archive.stdout.pipe(tar.stdin)
  const [[archiveCode], [tarCode]] = await Promise.all([once(archive, "close"), once(tar, "close")])
  if (archiveCode !== 0 || tarCode !== 0) {
    throw new Error(`Couldn't extract ${base}: ${errors.join("").trim()}`)
  }
}

// A change can add links that point outside the snapshot, so none are kept. The walk never goes
// through a link, which a recursive readdir does on some Node.js versions.
async function removeLinks(folder: string): Promise<void> {
  const entries = await readdir(folder, { withFileTypes: true })
  await Promise.all(
    entries.map((entry) => {
      const path = join(folder, entry.name)
      if (entry.isSymbolicLink()) return rm(path)
      if (entry.isDirectory()) return removeLinks(path)
    }),
  )
}

// Makes a throwaway copy of the base with the patches applied, in the system
// temporary folder so no enclosing repository's instructions apply to it.
export async function makeSnapshot(
  base: string,
  patches: string[],
  repository: string,
): Promise<Snapshot> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "replica-review-")))
  const remove = () => rm(directory, { recursive: true, force: true })
  const root = join(directory, "repository")
  const scratch = join(directory, "scratch")
  try {
    await Promise.all([mkdir(root), mkdir(scratch)])
    await extract(repository, base, root)
    for (const patch of patches.filter((patch) => patch !== "")) {
      const result = await runGit(root, ["apply", "--binary", "--whitespace=nowarn", "-"], {
        input: patch,
      })
      if (result.code !== 0) {
        throw new Error(`A patch didn't apply to the review snapshot: ${result.stderr.trim()}`)
      }
    }
    await removeLinks(root)
  } catch (error) {
    await remove()
    throw error
  }
  return { root, scratch, remove }
}
