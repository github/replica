import { execFileSync } from "node:child_process"
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

import { makeSnapshot } from "./index.ts"

const folders: string[] = []

afterEach(async () => {
  vi.unstubAllEnvs()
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
      "-c",
      "core.safecrlf=false",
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
async function commit(
  base: string,
  files: Record<string, string | Buffer>,
  links: Record<string, string>,
) {
  const source = join(base, "source")
  const data = join(base, "data")
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(source, path)), { recursive: true })
    await writeFile(join(source, path), content)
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

  it("keeps each file's committed line endings, whatever the attributes or the repository's settings ask for", async () => {
    const base = await tempFolder()
    const files = {
      ".gitattributes": "lf.txt eol=crlf\n",
      "lf.txt": "one\ntwo\n",
      "crlf.txt": "one\r\ntwo\r\n",
    }
    const { data, head } = await commit(base, files, {})
    git(data, "config", "core.autocrlf", "true")

    const snapshot = await makeSnapshot(head, [], data)
    folders.push(dirname(snapshot.root))

    for (const [path, text] of Object.entries(files)) {
      expect(await readFile(join(snapshot.root, path), "utf8"), path).toBe(text)
    }
  })

  it("copies each file's exact bytes and name, however large the file", async () => {
    const base = await tempFolder()
    const files: Record<string, string | Buffer> = {
      "binary.bin": Buffer.from([0x00, 0x0a, 0xff, 0x0d, 0x0a, 0x00]),
      "empty.txt": "",
      "docs/café.md": "# Café\n",
      // Larger than Git sends through a pipe at once.
      "large.bin": Buffer.from(Array.from({ length: 300_000 }, (_, index) => index % 256)),
    }
    const { data, head } = await commit(base, files, {})

    const snapshot = await makeSnapshot(head, [], data)
    folders.push(dirname(snapshot.root))

    for (const [path, content] of Object.entries(files)) {
      expect(await readFile(join(snapshot.root, path)), path).toEqual(Buffer.from(content))
    }
  })

  it("gives each guide its trusted text, whatever the change made of it or its folder", async () => {
    const base = await tempFolder()
    const { data, head } = await commit(
      base,
      {
        "AGENTS.md": "Marker: PR-ROOT\n",
        docs: "The change made the docs folder a file.\n",
        "hub/AGENTS.md/notes.md": "Marker: PR-FOLDER\n",
        "hub/server/x.ts": "export const x = 'PR'\n",
      },
      {},
    )
    const trusted = {
      "AGENTS.md": "Marker: TRUSTED-ROOT\n",
      "docs/testing-and-review.md": "Marker: TRUSTED-TESTING\n",
      "hub/AGENTS.md": "Marker: TRUSTED-HUB\n",
    }

    const snapshot = await makeSnapshot(head, [], data, {
      files: Object.entries(trusted).map(([path, text]) => ({ path, text })),
    })
    folders.push(dirname(snapshot.root))

    for (const [path, text] of Object.entries(trusted)) {
      expect(await readFile(join(snapshot.root, path), "utf8"), path).toBe(text)
    }
    expect(await readFile(join(snapshot.root, "hub/server/x.ts"), "utf8")).toBe(
      "export const x = 'PR'\n",
    )
  })

  it("removes what the change adds at guide paths the trusted copy lacks, and keeps the rest", async () => {
    const base = await tempFolder()
    const { data, head } = await commit(
      base,
      {
        "CONTRIBUTING.md": "Marker: PR-CONTRIBUTING\n",
        "hub/AGENTS.md/notes.md": "Marker: PR-FOLDER\n",
        notes: "The change made the notes folder a file.\n",
        "docs/new.md": "A new page.\n",
      },
      {},
    )

    const snapshot = await makeSnapshot(head, [], data, {
      files: [],
      absent: ["CONTRIBUTING.md", "hub/AGENTS.md", "notes/AGENTS.md"],
    })
    folders.push(dirname(snapshot.root))

    for (const path of ["CONTRIBUTING.md", "hub/AGENTS.md"]) {
      await expect(lstat(join(snapshot.root, path)), path).rejects.toThrow()
    }
    expect(await readFile(join(snapshot.root, "notes"), "utf8")).toBe(
      "The change made the notes folder a file.\n",
    )
    expect(await readFile(join(snapshot.root, "docs/new.md"), "utf8")).toBe("A new page.\n")
  })

  it.each([
    ["file", (path: string) => ({ files: [{ path, text: "Replaced.\n" }] })],
    ["absent path", (path: string) => ({ files: [], absent: [path] })],
  ])("refuses a trusted %s outside the snapshot", async (_, trusted) => {
    const base = await tempFolder()
    await writeFile(join(base, "victim.md"), "Outside the snapshot.\n")
    const { data, head } = await commit(base, { "README.md": "" }, {})
    // Both the snapshot's root and this folder sit below the system temporary folder.
    const path = `../../${basename(base)}/victim.md`

    await expect(makeSnapshot(head, [], data, trusted(path))).rejects.toThrow()
    expect(await readFile(join(base, "victim.md"), "utf8")).toBe("Outside the snapshot.\n")
  })

  it("refuses a commit with a Git folder, whatever its case, and leaves no snapshot behind", async () => {
    const base = await tempFolder()
    const { data, head } = await commit(base, { "README.md": "Read me.\n" }, {})
    // Git won't add a Git folder from a working folder, so the commit's tree is made directly.
    const mktree = (entries: string) =>
      execFileSync("git", ["mktree"], { cwd: data, input: entries, encoding: "utf8" }).trim()
    const blob = git(data, "rev-parse", `${head}:README.md`)
    const gitFolder = mktree(`100644 blob ${blob}\tconfig\n`)
    const tree = mktree(`040000 tree ${gitFolder}\t.GIT\n100644 blob ${blob}\tREADME.md\n`)
    const change = git(data, "commit-tree", tree, "-m", "change")
    const temporary = await tempFolder()
    vi.stubEnv("TMPDIR", temporary)

    await expect(makeSnapshot(change, [], data)).rejects.toThrow(/\.GIT/)
    expect(await readdir(temporary)).toEqual([])
  })
})
