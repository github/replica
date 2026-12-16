import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { dirname, join, resolve } from "node:path"

import { afterEach, describe, expect, it } from "vitest"
import { parse } from "yaml"

import { detectHubCiChanges, selectJourneys } from "."
import type { Workflow } from "../check-ci-workflows/types.ts"

const root = resolve(import.meta.dirname, "../..")
const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function fixture() {
  const directory = mkdtempSync(join(root, ".ci-changes-test-"))
  directories.push(directory)
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=CI test",
        "-c",
        "user.email=ci@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd: directory, encoding: "utf8", stdio: "pipe" },
    ).trim()
  git("init", "-b", "main")
  git("commit", "--allow-empty", "-m", "initial")
  const base = git("rev-parse", "HEAD")
  const write = (path: string) => {
    mkdirSync(dirname(join(directory, path)), { recursive: true })
    writeFileSync(join(directory, path), "changed\n")
  }
  const commit = () => {
    git("add", ".")
    git("commit", "-m", "change")
    return git("rev-parse", "HEAD")
  }
  return { directory, git, base, write, commit }
}

describe("detectHubCiChanges()", () => {
  it.each([
    ["hub/server/routes/example.ts", true, false],
    [".github/plugin/marketplace.json", false, true],
    ["actions/build/package-lock.json", true, true],
    ["actions/build/package.json", true, true],
    ["actions/build/scripts/digest-dist-package/index.mjs", true, false],
    ["starters/minimal/package.json", true, false],
    ["starters/catalog.tsv", true, false],
    ["starters/shared/.agents/skills/prototype-controls/references/sets.md", true, true],
    ["starters/shared/.agents/skills/review-hub-feedback/references/handoff.md", true, true],
    ["starters/shared/scripts/register-preview-server.mts", true, true],
    ["scripts/create-prototype-repo.sh", true, false],
    ["scripts/starter-catalog.sh", true, false],
    ["hub/client/features/shared/index.tsx", true, true],
    ["hub/script/build-extension-modules.mjs", true, true],
    ["hub/script/tests/build-controls.test.mjs", true, true],
    ["hub/public/avatar-placeholder.svg", true, true],
    ["hub/.storybook/preview-fixtures/build-controls/controls.js", true, true],
    ["hub/server/assets/hosted-preview-bridge.ts", true, true],
    ["hub/server/assets/hosted-review-bridge.ts", true, true],
    ["hub/package-lock.json", true, true],
    ["hub/package.json", true, true],
    ["hub/vitest.config.ts", true, true],
    ["hub/test/setup.ts", true, true],
    ["hub/vite-aliases.ts", true, true],
    ["hub/vite.prototype-canvas.config.mjs", true, true],
    ["hub/tsconfig.json", true, true],
    ["hub/.prettierrc.json", true, true],
    ["hub/.npmrc", true, true],
    ["hub/.gitattributes", true, true],
    [".github/extensions/replica-prototype/new-module/index.mts", true, true],
    ["packages/learning/src/recall.mjs", true, true],
    [".github/workflows/hub-ci.yml", true, true],
    ["scripts/detect-hub-ci-changes/index.ts", true, true],
    [".gitattributes", true, true],
    ["eslint.config.mjs", true, false],
    ["docs/testing-and-review.md", false, false],
    ["scripts/check-starter.sh", false, false],
    ["hub-like/client/example.ts", false, false],
  ])("selects the consuming jobs for %s", (path, hub, canvas) => {
    const repository = fixture()
    repository.write(path)
    const head = repository.commit()
    expect(detectHubCiChanges(repository.base, head, repository.directory)).toEqual({ hub, canvas })
  })

  describe("selectJourneys()", () => {
    it.each(["hub-local-sign-in", "canvas-controls"])(
      "selects only %s when its flow file changes",
      (id) => {
        expect(selectJourneys([`hub/test/flows/${id}.flow.ts`])).toEqual({
          selected: [id],
          gaps: { hub: [], canvas: [] },
        })
      },
    )

    it("selects both journeys once when shared recording code changes", () => {
      const result = selectJourneys([
        "hub/test/flows/record-flow/index.ts",
        "hub/test/flows/hub-local-sign-in.flow.ts",
      ])

      expect(result.selected.toSorted()).toEqual(["canvas-controls", "hub-local-sign-in"])
      expect(result.gaps).toEqual({ hub: [], canvas: [] })
    })

    it("records matched production paths and separately reports uncovered changes", () => {
      const path = "hub/server/domains/reviews/other.ts"

      expect(
        selectJourneys(["README.md", path, "hub/client/application/hub/routes/sign-in/index.tsx"]),
      ).toEqual({
        selected: ["hub-local-sign-in"],
        gaps: { hub: [path], canvas: [] },
      })
    })
  })

  it("uses the PR merge base instead of changes made only on the base branch", () => {
    const repository = fixture()
    repository.git("checkout", "-b", "pr")
    repository.write("docs/guide.md")
    const head = repository.commit()
    repository.git("checkout", "main")
    repository.write("hub/server/base-only.ts")
    const base = repository.commit()

    expect(detectHubCiChanges(base, head, repository.directory)).toEqual({
      hub: false,
      canvas: false,
    })
  })

  it("includes deleted paths and both sides of renames across project boundaries", () => {
    const repository = fixture()
    repository.write("hub/client/old\n name.ts")
    const base = repository.commit()
    repository.git("checkout", "-b", "rename")
    mkdirSync(join(repository.directory, "docs"))
    renameSync(
      join(repository.directory, "hub/client/old\n name.ts"),
      join(repository.directory, "docs/renamed.ts"),
    )
    const renamed = repository.commit()
    expect(detectHubCiChanges(base, renamed, repository.directory)).toEqual({
      hub: true,
      canvas: true,
    })

    repository.git("checkout", "-b", "delete", base)
    rmSync(join(repository.directory, "hub/client/old\n name.ts"))
    const deleted = repository.commit()
    expect(detectHubCiChanges(base, deleted, repository.directory)).toEqual({
      hub: true,
      canvas: true,
    })
  })

  it("prints workflow outputs and fails rather than reporting no changes for invalid commits", () => {
    const repository = fixture()
    const command = resolve(import.meta.dirname, "index.ts")
    const run = (base: string, head: string) =>
      execFileSync(process.execPath, [command, base, head], {
        cwd: repository.directory,
        encoding: "utf8",
        stdio: "pipe",
      })
    repository.write(".github/plugin/marketplace.json")
    const head = repository.commit()
    expect(run(repository.base, head)).toBe("hub=false\ncanvas=true\n")
    expect(() => run("missing-commit", head)).toThrow()
    expect(() => run("", head)).toThrow(/base and head commit SHAs/)
  })

  it("runs both job sets on pushes and detects PR changes through the workflow step", () => {
    const repository = fixture()
    repository.write("docs/guide.md")
    const head = repository.commit()
    const script = "scripts/detect-hub-ci-changes/index.ts"
    mkdirSync(dirname(join(repository.directory, script)), { recursive: true })
    copyFileSync(join(root, script), join(repository.directory, script))
    const workflow = parse(
      readFileSync(join(root, ".github/workflows/hub-ci.yml"), "utf8"),
    ) as Workflow
    const run = workflow.jobs.changes.steps?.find((step) => step.id === "changes")?.run
    assert(run)
    for (const [event, output] of [
      ["push", "hub=true\ncanvas=true\n"],
      [
        "pull_request",
        'hub=false\ncanvas=false\njourneys=[]\njourney_gaps={"hub":[],"canvas":[]}\n',
      ],
    ]) {
      const outputFile = join(repository.directory, `${event}-output`)
      execFileSync("bash", ["-e", "-o", "pipefail", "-c", run], {
        cwd: repository.directory,
        env: {
          ...process.env,
          EVENT_NAME: event,
          BASE_SHA: event === "pull_request" ? repository.base : "",
          HEAD_SHA: event === "pull_request" ? head : "",
          GITHUB_OUTPUT: outputFile,
        },
        stdio: "pipe",
      })
      expect(readFileSync(outputFile, "utf8")).toBe(output)
    }
  })
})
