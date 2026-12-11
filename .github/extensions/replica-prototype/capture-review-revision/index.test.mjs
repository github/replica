import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { appendFile, chmod, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { describe, it } from "node:test"

import { captureReviewRevision } from "./index.mjs"

// Host Git configuration, such as a global core.safecrlf, must not change these fixtures.
process.env.GIT_CONFIG_NOSYSTEM = "1"
process.env.GIT_CONFIG_GLOBAL = path.join(process.cwd(), "storage/replica-extension-tests/none")

async function withRepository(run) {
  const workspace = path.join(process.cwd(), "storage/replica-extension-tests", randomUUID())
  const repositoryPath = path.join(workspace, "repository")
  await mkdir(repositoryPath, { recursive: true })
  function git(...args) {
    return execFileSync("git", args, {
      cwd: repositoryPath,
      encoding: "utf8",
      stdio: "pipe",
    }).trim()
  }
  try {
    git("init", "-q", "-b", "prototype")
    git("config", "user.name", "Replica")
    git("config", "user.email", "replica@example.com")
    git("config", "commit.gpgsign", "false")
    await writeFile(path.join(repositoryPath, "tracked.txt"), "original\n")
    await writeFile(path.join(repositoryPath, ".gitignore"), "ignored.txt\n")
    git("add", ".")
    git("commit", "-qm", "Fixture")
    await run({ repositoryPath }, git, workspace)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
}

describe("captureReviewRevision()", () => {
  it("returns the actual HEAD tree and commit for a clean checkout and excludes ignored files", async () => {
    await withRepository(async (context, git) => {
      await writeFile(path.join(context.repositoryPath, "ignored.txt"), "local secret\n")

      const revision = await captureReviewRevision(context)

      assert.deepEqual(revision, {
        treeSha: git("rev-parse", "HEAD^{tree}"),
        commitSha: git("rev-parse", "HEAD"),
        clean: true,
      })
      await writeFile(path.join(context.repositoryPath, "ignored.txt"), "changed secret\n")
      assert.deepEqual(await captureReviewRevision(context), revision)
    })
  })

  it("captures working-tree contents rather than staged contents without changing the real index", async () => {
    await withRepository(async (context, git) => {
      const tracked = path.join(context.repositoryPath, "tracked.txt")
      await writeFile(tracked, "staged\n")
      git("add", "tracked.txt")
      const indexPath = path.join(context.repositoryPath, ".git/index")
      const stagedTree = git("write-tree")
      const index = await readFile(indexPath)
      const stagedRevision = await captureReviewRevision(context)
      assert.equal(stagedRevision.treeSha, stagedTree)
      assert.equal(stagedRevision.clean, false)
      assert.deepEqual(await readFile(indexPath), index)
      await writeFile(tracked, "unstaged after staging\n")

      const revision = await captureReviewRevision(context)

      assert.equal(revision.clean, false)
      assert.equal(revision.commitSha, git("rev-parse", "HEAD"))
      assert.notEqual(revision.treeSha, stagedTree)
      assert.notEqual(revision.treeSha, git("rev-parse", "HEAD^{tree}"))
      assert.equal(git("show", `${revision.treeSha}:tracked.txt`), "unstaged after staging")
      assert.deepEqual(await readFile(indexPath), index)
      assert.equal(git("write-tree"), stagedTree)
      assert.deepEqual(await captureReviewRevision(context), revision)
    })
  })

  it("includes nonignored untracked files even when Git status hides them", async () => {
    await withRepository(async (context, git) => {
      git("config", "status.showUntrackedFiles", "no")
      const originalTree = git("rev-parse", "HEAD^{tree}")
      await writeFile(path.join(context.repositoryPath, "new file.txt"), "new contents\n")

      const revision = await captureReviewRevision(context)

      assert.equal(revision.clean, false)
      assert.notEqual(revision.treeSha, originalTree)
      assert.equal(git("show", `${revision.treeSha}:new file.txt`), "new contents")
      assert.equal(git("diff", "--cached"), "")
      await rm(path.join(context.repositoryPath, "new file.txt"))
      assert.equal((await captureReviewRevision(context)).treeSha, originalTree)
    })
  })

  it("records tracked deletions without staging them", async () => {
    await withRepository(async (context, git) => {
      await rm(path.join(context.repositoryPath, "tracked.txt"))

      const revision = await captureReviewRevision(context)

      assert.equal(revision.clean, false)
      assert.notEqual(revision.treeSha, git("rev-parse", "HEAD^{tree}"))
      assert.equal(git("ls-tree", "--name-only", revision.treeSha, "tracked.txt"), "")
      assert.equal(git("diff", "--cached"), "")
    })
  })

  it("normalizes CRLF files without changing checkout state for each autocrlf setting", async () => {
    await withRepository(async (context, git) => {
      git("config", "core.safecrlf", "warn")
      await writeFile(path.join(context.repositoryPath, ".gitattributes"), "*.txt text eol=lf\n")
      const tracked = path.join(context.repositoryPath, "tracked.txt")
      const untracked = path.join(context.repositoryPath, "untracked.txt")
      await writeFile(tracked, "staged\n")
      git("add", ".")
      await writeFile(tracked, "changed\r\nsecond\r\n")
      await writeFile(untracked, "new\r\nsecond\r\n")
      const indexPath = path.join(context.repositoryPath, ".git/index")
      const configPath = path.join(context.repositoryPath, ".git/config")
      const index = await readFile(indexPath)
      const head = git("rev-parse", "HEAD")
      let normalizedTree

      for (const autocrlf of ["true", "input", "false"]) {
        git("config", "core.autocrlf", autocrlf)
        const config = await readFile(configPath)

        const revision = await captureReviewRevision(context)

        assert.equal(revision.clean, false)
        assert.equal(revision.commitSha, head)
        assert.equal(git("show", `${revision.treeSha}:tracked.txt`), "changed\nsecond")
        assert.equal(git("show", `${revision.treeSha}:untracked.txt`), "new\nsecond")
        if (normalizedTree) assert.equal(revision.treeSha, normalizedTree)
        normalizedTree = revision.treeSha
        assert.deepEqual(await readFile(indexPath), index)
        assert.deepEqual(await readFile(configPath), config)
        assert.equal(git("rev-parse", "HEAD"), head)
        assert.equal(await readFile(tracked, "utf8"), "changed\r\nsecond\r\n")
        assert.equal(await readFile(untracked, "utf8"), "new\r\nsecond\r\n")
      }
    })
  })

  for (const [label, setSafecrlf] of [
    ["true", (git) => git("config", "core.safecrlf", "true")],
    [
      "a bare key",
      (_git, repositoryPath) =>
        appendFile(path.join(repositoryPath, ".git/config"), "[core]\n\tsafecrlf\n"),
    ],
  ]) {
    it(`preserves safecrlf rejection when core.safecrlf is ${label} and identifies the failed Git stage`, async () => {
      await withRepository(async (context, git) => {
        git("config", "core.autocrlf", "false")
        await setSafecrlf(git, context.repositoryPath)
        await writeFile(path.join(context.repositoryPath, ".gitattributes"), "*.txt text eol=lf\n")
        const tracked = path.join(context.repositoryPath, "tracked.txt")
        await writeFile(tracked, "irreversible\r\nconversion\r\n")
        const indexPath = path.join(context.repositoryPath, ".git/index")
        const configPath = path.join(context.repositoryPath, ".git/config")
        const index = await readFile(indexPath)
        const config = await readFile(configPath)
        const head = git("rev-parse", "HEAD")

        await assert.rejects(
          () => captureReviewRevision(context),
          (error) => {
            assert.match(error.message, /git add/i)
            assert.match(error.message, /exit code 128/i)
            assert.match(error.message, /CRLF would be replaced by LF in tracked\.txt/i)
            return true
          },
        )

        assert.deepEqual(await readFile(indexPath), index)
        assert.deepEqual(await readFile(configPath), config)
        assert.equal(git("rev-parse", "HEAD"), head)
        assert.equal(await readFile(tracked, "utf8"), "irreversible\r\nconversion\r\n")
      })
    })
  }

  it("captures the same tree as git add when line endings mismatch", async () => {
    await withRepository(async (context, git, workspace) => {
      for (const [autocrlf, safecrlf, text] of [
        ["input", "warn", "first\r\nsecond\r\n"],
        ["true", undefined, "first\nsecond\n"],
      ]) {
        git("config", "core.autocrlf", autocrlf)
        if (safecrlf) git("config", "core.safecrlf", safecrlf)
        else git("config", "--unset-all", "core.safecrlf")
        for (let index = 0; index < 40; index++)
          await writeFile(path.join(context.repositoryPath, `file-${index}.txt`), text)
        const configPath = path.join(context.repositoryPath, ".git/config")
        const config = await readFile(configPath)
        const env = { ...process.env, GIT_INDEX_FILE: path.join(workspace, `index-${autocrlf}`) }
        const reference = spawnSync("git", ["add", "--all", "--", "."], {
          cwd: context.repositoryPath,
          encoding: "utf8",
          env,
        })
        assert.equal(reference.status, 0)
        assert.match(reference.stderr, /will be replaced by/)
        const expectedTree = execFileSync("git", ["write-tree"], {
          cwd: context.repositoryPath,
          encoding: "utf8",
          env,
        }).trim()

        const revision = await captureReviewRevision(context)

        assert.deepEqual(revision, {
          treeSha: expectedTree,
          commitSha: git("rev-parse", "HEAD"),
          clean: false,
        })
        assert.deepEqual(await readFile(configPath), config)
        assert.equal(await readFile(path.join(context.repositoryPath, "file-0.txt"), "utf8"), text)
      }
    })
  })

  const unreadableTest = { skip: process.platform !== "win32" && process.getuid?.() === 0 }

  // Makes `git add` fail on one file while add.ignoreErrors lets it report every other path.
  async function withUnreadableFile(repositoryPath, run) {
    const unreadable = path.join(repositoryPath, "m-unreadable.txt")
    await writeFile(unreadable, "private\n")
    function setReadable(readable) {
      if (process.platform !== "win32") return chmod(unreadable, readable ? 0o644 : 0o000)
      execFileSync(
        "icacls",
        readable
          ? [unreadable, "/remove:d", process.env.USERNAME]
          : [unreadable, "/deny", `${process.env.USERNAME}:(R)`],
        { stdio: "pipe" },
      )
    }
    await setReadable(false)
    try {
      await run()
    } finally {
      await setReadable(true)
    }
  }

  for (const safecrlf of ["warn", undefined]) {
    it(
      `keeps a Git error visible without advisory line-ending warnings when core.safecrlf is ${safecrlf ?? "unset"}`,
      unreadableTest,
      async () => {
        await withRepository(async (context, git) => {
          git("config", "core.autocrlf", "false")
          git("config", "core.safecrlf", "warn")
          if (!safecrlf) git("config", "--unset-all", "core.safecrlf")
          git("config", "add.ignoreErrors", "true")
          await writeFile(
            path.join(context.repositoryPath, ".gitattributes"),
            "*.txt text eol=lf\n",
          )
          for (let index = 0; index < 60; index++) {
            const suffix = String(index).padStart(2, "0")
            await writeFile(path.join(context.repositoryPath, `a-${suffix}.txt`), "first\r\n")
            await writeFile(path.join(context.repositoryPath, `z-${suffix}.txt`), "last\r\n")
          }
          await withUnreadableFile(context.repositoryPath, () =>
            assert.rejects(
              () => captureReviewRevision(context),
              (error) => {
                assert.match(error.message, /git add; exit code 1\)/i)
                assert.match(error.message, /m-unreadable\.txt/)
                assert.doesNotMatch(error.message, /warning lines omitted|will be replaced/i)
                assert.ok(error.message.length < 3000)
                return true
              },
            ),
          )
        })
      },
    )
  }

  it("omits repeated Git warnings so the Git error stays visible", unreadableTest, async () => {
    await withRepository(async (context, git, workspace) => {
      git("config", "add.ignoreErrors", "true")
      git("config", "advice.addEmbeddedRepo", "false")
      const nested = path.join(workspace, "nested")
      execFileSync("git", ["init", "-q", nested], { stdio: "pipe" })
      execFileSync(
        "git",
        [
          "-C",
          nested,
          "-c",
          "user.name=Replica",
          "-c",
          "user.email=replica@example.com",
          "-c",
          "commit.gpgsign=false",
          "commit",
          "-q",
          "--allow-empty",
          "-m",
          "Nested",
        ],
        { stdio: "pipe" },
      )
      // Each embedded repository adds a warning line that core.safecrlf cannot silence.
      for (let index = 0; index < 60; index++) {
        const name = `embedded-${String(index).padStart(2, "0")}`
        await cp(path.join(nested, ".git"), path.join(context.repositoryPath, name, ".git"), {
          recursive: true,
        })
      }
      await withUnreadableFile(context.repositoryPath, () =>
        assert.rejects(
          () => captureReviewRevision(context),
          (error) => {
            assert.match(error.message, /git add; exit code 1\)/i)
            assert.match(error.message, /m-unreadable\.txt/)
            assert.match(error.message, /\[\d+ Git warning lines omitted\.\]/)
            assert.doesNotMatch(error.message, /embedded git repository/)
            assert.ok(error.message.length < 3000)
            return true
          },
        ),
      )
    })
  })

  it("reports an unavailable checkout instead of a missing Git installation", async () => {
    await withRepository(async (_context, _git, workspace) => {
      const repositoryPath = path.join(workspace, "removed")

      await assert.rejects(
        () => captureReviewRevision({ repositoryPath }),
        (error) => {
          assert.match(error.message, /prototype checkout is unavailable/)
          assert.doesNotMatch(error.message, /not installed/)
          return true
        },
      )
    })
  })

  it(
    "fails an optional Git check that times out instead of treating its exit code as success",
    { skip: process.platform === "win32" },
    async () => {
      await withRepository(async (context, _git, workspace) => {
        const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim()
        const bin = path.join(workspace, "bin")
        await mkdir(bin)
        await writeFile(
          path.join(bin, "git"),
          `#!/bin/sh
case " $* " in
  *" --get-regexp "*) trap 'exit 1' TERM; sleep 30 >/dev/null 2>&1 & wait; exit 1 ;;
esac
exec '${realGit}' "$@"
`,
        )
        await chmod(path.join(bin, "git"), 0o755)
        const originalPath = process.env.PATH
        process.env.PATH = `${bin}${path.delimiter}${originalPath}`
        try {
          await assert.rejects(
            () => captureReviewRevision(context),
            (error) => {
              assert.match(error.message, /config/)
              assert.match(error.message, /timed out/)
              return true
            },
          )
        } finally {
          process.env.PATH = originalPath
        }
      })
    },
  )

  it("rejects dirty submodules instead of claiming their unchanged gitlink identifies the preview", async () => {
    await withRepository(async (context, git, workspace) => {
      const source = path.join(workspace, "submodule-source")
      await mkdir(source)
      execFileSync("git", ["init", "-q", source], { stdio: "pipe" })
      await writeFile(path.join(source, "component.txt"), "original\n")
      execFileSync("git", ["-C", source, "add", "."], { stdio: "pipe" })
      execFileSync(
        "git",
        [
          "-C",
          source,
          "-c",
          "user.name=Replica",
          "-c",
          "user.email=replica@example.com",
          "-c",
          "commit.gpgsign=false",
          "commit",
          "-qm",
          "Submodule fixture",
        ],
        { stdio: "pipe" },
      )
      git("-c", "protocol.file.allow=always", "submodule", "add", source, "component")
      git("commit", "-qm", "Add submodule")
      assert.equal((await captureReviewRevision(context)).clean, true)
      await writeFile(path.join(context.repositoryPath, "component/component.txt"), "dirty\n")

      await assert.rejects(() => captureReviewRevision(context), /submodule/i)
    })
  })
})
