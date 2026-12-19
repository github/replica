import { spawn } from "node:child_process"
import { once } from "node:events"
import { lstat, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { gitSettings, readBlobs, readGit, runGit } from "../git/index.ts"

export interface Snapshot {
  // The repository the reviewer reads, with no Git history.
  root: string
  // A sibling folder for the Copilot runtime's own state.
  scratch: string
  remove: () => Promise<void>
}

// Refuses a path that could leave the snapshot or write into a Git folder.
function pathParts(path: string) {
  const parts = path.split("/")
  const unsafe = (part: string) =>
    part === "" || part === "." || part === ".." || part.toLowerCase() === ".git"
  if (parts.some(unsafe)) {
    throw new Error(`${JSON.stringify(path)} isn't a path in the review snapshot.`)
  }
  return parts
}

interface TreeFile {
  oid: string
  parts: string[]
  executable: boolean
}

// The regular and executable files in a commit or tree, leaving out links and submodules.
async function treeFiles(repository: string, tree: string) {
  const listing = await readGit(repository, ["ls-tree", "-r", "-z", "--full-tree", tree])
  const files: TreeFile[] = []
  for (const entry of listing.split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t")
    const [mode, type, oid] = entry.slice(0, tab).split(" ")
    if (type !== "blob" || (mode !== "100644" && mode !== "100755")) continue
    const path = Buffer.from(entry.slice(tab + 1), "latin1").toString("utf8")
    files.push({ oid, parts: pathParts(path), executable: mode === "100755" })
  }
  return files
}

// Copies a commit's or tree's files as committed, without its .git folder, so a reviewer can't
// read history. The bytes come straight from Git's object store, so no attributes, filters or
// line ending settings, whether from the change or the checkout, can hide or rewrite a file.
async function extract(repository: string, tree: string, root: string) {
  const files = await treeFiles(repository, tree)
  const git = spawn("git", ["-C", repository, "cat-file", "--batch", "--buffer"], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ...gitSettings },
  })
  const errors: string[] = []
  git.stderr.on("data", (chunk) => errors.push(String(chunk)))
  // Git exiting early closes the pipe; its exit code reports it.
  git.stdin.on("error", () => {})
  git.stdin.end(files.map(({ oid }) => `${oid}\n`).join(""))
  const write = async () => {
    const folders = new Set<string>()
    let next = 0
    for await (const bytes of readBlobs(git.stdout)) {
      const file = files[next++]
      if (!file) throw new Error("Git sent more files than were asked for.")
      const target = join(root, ...file.parts)
      if (!folders.has(dirname(target))) {
        await mkdir(dirname(target), { recursive: true })
        folders.add(dirname(target))
      }
      await writeFile(target, bytes, { mode: file.executable ? 0o755 : 0o644 })
    }
    return next
  }
  try {
    const [[code], written] = await Promise.all([once(git, "close"), write()])
    if (code !== 0 || written !== files.length) {
      throw new Error(`Couldn't copy the files of ${tree}: ${errors.join("").trim()}`)
    }
  } catch (error) {
    git.kill()
    throw error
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

export interface SnapshotFile {
  // Relative to the repository root, with forward slashes.
  path: string
  text: string
}

// Files from a trusted copy of the repository, such as main's guides, that the snapshot keeps
// as the trusted copy has them, whatever the change does to them.
export interface TrustedFiles {
  files: SnapshotFile[]
  // Paths the trusted copy has no file at.
  absent?: string[]
}

// Puts trusted text at a path in the snapshot. Whatever the change left at that path, or at a
// folder above it, is replaced.
async function placeFile(root: string, file: SnapshotFile) {
  const parts = pathParts(file.path)
  let folder = root
  for (const part of parts.slice(0, -1)) {
    folder = join(folder, part)
    const found = await lstat(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined
      throw error
    })
    if (found && !found.isDirectory()) await rm(folder, { force: true })
  }
  const target = join(root, ...parts)
  await rm(target, { recursive: true, force: true })
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, file.text)
}

// Removes whatever the change added at a path the trusted copy has no file at.
async function removePath(root: string, path: string) {
  const target = join(root, ...pathParts(path))
  const found = await lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined
    throw error
  })
  if (found) await rm(target, { recursive: true, force: true })
}

// Makes a throwaway copy of the base with the patches applied and the trusted files kept, in the
// system temporary folder so no enclosing repository's instructions apply to it.
export async function makeSnapshot(
  base: string,
  patches: string[],
  repository: string,
  trusted: TrustedFiles = { files: [] },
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
    for (const path of trusted.absent ?? []) await removePath(root, path)
    for (const file of trusted.files) await placeFile(root, file)
  } catch (error) {
    await remove()
    throw error
  }
  return { root, scratch, remove }
}
