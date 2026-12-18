import { execFileSync } from "node:child_process"
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { makeSnapshot } from "./index.ts"

const folders: string[] = []

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })))
})

async function tempFolder() {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "review-snapshot-")))
  folders.push(folder)
  return folder
}

function git(cwd: string, ...args: string[]) {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    },
  ).trim()
}

// Commits the files and links, then fetches the commit into a repository with an empty working
// folder, as the review workflow does.
async function commit(base: string, files: Record<string, string>, links: Record<string, string>) {
  const source = join(base, "source")
  const data = join(base, "data")
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(source, path)), { recursive: true })
    await writeFile(join(source, path), text)
  }
  for (const [path, target] of Object.entries(links)) {
    await mkdir(dirname(join(source, path)), { recursive: true })
    await symlink(target, join(source, path))
  }
  git(source, "init", "-q", "-b", "main")
  git(source, "add", "-A")
  git(source, "commit", "-qm", "change")
  git(base, "init", "-q", "-b", "main", data)
  git(data, "fetch", "-q", "--no-tags", source, "+refs/heads/main:refs/remotes/source/main")
  return { data, head: git(data, "rev-parse", "refs/remotes/source/main") }
}

describe("makeSnapshot", () => {
  it("copies the commit's files as committed, with no history or links", async () => {
    const base = await tempFolder()
    await writeFile(join(base, "secret.txt"), "Outside the snapshot.\n")
    const files = {
      ".gitattributes": "hidden.txt export-ignore\nstamp.txt export-subst\n",
      "hidden.txt": "Hidden from the review.\n",
      "stamp.txt": "Commit $Format:%H$\n",
      "hub/a.ts": "export const a = 1\n",
      "docs/guide.md": "# Guide\n",
    }
    const links = {
      escape: join(base, "secret.txt"),
      "hub/same-folder": "a.ts",
      "linked-folder": "docs",
      dangling: "missing/file",
    }
    const { data, head } = await commit(base, files, links)

    const snapshot = await makeSnapshot(head, [], data)

    for (const [path, text] of Object.entries(files)) {
      expect(await readFile(join(snapshot.root, path), "utf8"), path).toBe(text)
    }
    for (const path of [".git", ...Object.keys(links)]) {
      await expect(lstat(join(snapshot.root, path)), path).rejects.toThrow()
    }
    expect(dirname(snapshot.scratch)).toBe(dirname(snapshot.root))
    // The runtime checks reads against resolved paths, which a linked root would never match.
    expect(snapshot.root).toBe(await realpath(snapshot.root))

    await snapshot.remove()

    await expect(stat(dirname(snapshot.root))).rejects.toThrow()
  })

  it("removes a link to a folder without following it out of the snapshot", async () => {
    const base = await tempFolder()
    const outside = join(base, "outside")
    await mkdir(outside)
    await writeFile(join(outside, "file.txt"), "Outside the snapshot.\n")
    await symlink("file.txt", join(outside, "link"))
    const { data, head } = await commit(
      base,
      { "hub/a.ts": "export const a = 1\n" },
      { escape: outside },
    )

    const snapshot = await makeSnapshot(head, [], data)
    folders.push(dirname(snapshot.root))

    await expect(lstat(join(snapshot.root, "escape"))).rejects.toThrow()
    expect((await lstat(join(outside, "link"))).isSymbolicLink()).toBe(true)
  })

  it("keeps every file as committed when made from a checkout with export attributes", async () => {
    const base = await tempFolder()
    const files = {
      ".gitattributes": "hidden.txt export-ignore\nstamp.txt export-subst\n",
      "hidden.txt": "Hidden from the review.\n",
      "stamp.txt": "Commit $Format:%H$\n",
    }
    const { head } = await commit(base, files, {})

    const snapshot = await makeSnapshot(head, [], join(base, "source"))
    folders.push(dirname(snapshot.root))

    for (const [path, text] of Object.entries(files)) {
      expect(await readFile(join(snapshot.root, path), "utf8"), path).toBe(text)
    }
  })
})
