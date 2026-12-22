import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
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
  const write = (path: string, contents = "changed\n") => {
    mkdirSync(dirname(join(directory, path)), { recursive: true })
    writeFileSync(join(directory, path), contents)
  }
  const commit = () => {
    git("add", ".")
    git("commit", "-m", "change")
    return git("rev-parse", "HEAD")
  }
  return { directory, git, base, write, commit }
}

function writeJourney(
  repository: ReturnType<typeof fixture>,
  id: string,
  paths: string[],
  directory = "hub/test/flows",
) {
  repository.write(`${directory}/${id}.flow.ts`)
  repository.write(
    `${directory}/${id}.coverage.json`,
    `${JSON.stringify({ id, paths }, null, 2)}\n`,
  )
}

function workflowChangeRunner(repository: ReturnType<typeof fixture>) {
  const script = "scripts/detect-hub-ci-changes/index.ts"
  repository.write(script, readFileSync(join(root, script), "utf8"))
  const workflow = parse(
    readFileSync(join(root, ".github/workflows/hub-ci.yml"), "utf8"),
  ) as Workflow

  return (id: string, event: "push" | "pull_request", head: string) => {
    const run = workflow.jobs.changes.steps?.find((step) => step.id === id)?.run
    assert(run)
    const outputFile = join(repository.directory, `${event}-${id}-output`)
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
    return readFileSync(outputFile, "utf8")
  }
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
    ["hub/font-license-plugin.ts", true, true],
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
    it.each([
      [
        "hub/client/application/prototype-canvas/index.tsx",
        [
          "canvas-comment-and-reply",
          "canvas-controls",
          "canvas-pick-and-polish",
          "canvas-review-in-hub",
        ],
      ],
      [
        "hub/client/features/prototype-canvas-improvement-notes/index.tsx",
        "canvas-pick-and-polish",
      ],
      [
        "hub/client/features/review-thread-reply-form/index.tsx",
        [
          "canvas-comment-and-reply",
          "canvas-pick-and-polish",
          "review-comment-actions",
          "review-prototype-feedback",
        ],
      ],
      ["hub/client/hooks/use-prototype-controls-connection/index.ts", "canvas-controls"],
      ["hub/client/utils/prototype-controls-connection/index.ts", "canvas-controls"],
      [
        "hub/client/utils/prototype-controls-url/storage/index.ts",
        ["canvas-controls", "share-prototype-link"],
      ],
      ["hub/client/application/hub-application/index.tsx", "hub-local-sign-in"],
      ["hub/client/pages/home-index-page/index.tsx", "hub-local-sign-in"],
      ["hub/client/application/hub/read-prototype-query/index.ts", "open-older-build"],
      ["hub/client/application/hub/read-review-query/index.ts", "manage-review-notifications"],
      ["hub/client/application/hub/read-route-query/index.ts", "find-prototype"],
      [
        "hub/client/application/hub/requests/get-workspace/index.ts",
        ["dismiss-welcome", "edit-branch-exclusions", "manage-review-notifications"],
      ],
      ["hub/client/application/hub/requests/get-authors/index.ts", "find-prototype"],
      [
        "hub/client/application/hub/requests/get-prototype/index.ts",
        ["manage-review-notifications", "open-older-build"],
      ],
      ["hub/client/application/hub/requests/get-build-history/index.ts", "open-older-build"],
      ["hub/client/application/hub/screens/build-history-screen/index.tsx", "open-older-build"],
      [
        "hub/server/routes/build-preview/serve/get/index.ts",
        ["hub-local-sign-in", "manage-review-notifications", "open-older-build"],
      ],
      [
        "hub/server/domains/prototypes/edit-prototype-metadata/index.ts",
        "register-prototype-listing",
      ],
      [
        "hub/client/components/prototype-canvas-dialog/styles.module.css",
        ["edit-branch-exclusions", "register-prototype-listing"],
      ],
      [
        "hub/client/application/hub/routes/repository/index.tsx",
        ["find-prototype", "hub-local-sign-in", "register-prototype-listing"],
      ],
      [
        "hub/client/application/hub/screens/repository-screen/index.tsx",
        ["find-prototype", "hub-local-sign-in", "register-prototype-listing"],
      ],
      [
        "hub/client/application/hub/screens/prototype-screen/index.tsx",
        [
          "hub-local-sign-in",
          "manage-review-notifications",
          "open-older-build",
          "review-prototype-feedback",
        ],
      ],
      [
        "hub/client/pages/prototypes-show-page/index.tsx",
        [
          "canvas-review-in-hub",
          "hub-local-sign-in",
          "manage-review-notifications",
          "open-older-build",
          "review-prototype-feedback",
        ],
      ],
      [
        "hub/server/routes/api/auth/start/post/index.ts",
        ["hub-local-sign-in", "manage-review-notifications"],
      ],
    ])("selects the registered journeys for %s", (path, ids) => {
      const repository = fixture()
      const files = execFileSync(
        "git",
        ["ls-files", "-z", "--", "hub/test/flows/*.flow.ts", "hub/test/flows/*.coverage.json"],
        { cwd: root, encoding: "utf8" },
      )
      for (const file of files.split("\0").filter(Boolean)) {
        repository.write(file, readFileSync(join(root, file), "utf8"))
      }

      expect(selectJourneys([path], repository.commit(), repository.directory)).toEqual({
        selected: [ids].flat(),
        gaps: { hub: [], canvas: [] },
      })
    })

    it("selects the matching journey and reports an uncovered Hub path", () => {
      const repository = fixture()
      writeJourney(repository, "workspace-permissions", ["hub/server/features/permissions/"])
      writeJourney(repository, "profile-settings", ["hub/server/features/settings/"])
      const head = repository.commit()
      const gap = "hub/server/experimental/unmapped.ts"

      expect(
        selectJourneys(
          ["hub/server/features/permissions/update.ts", gap],
          head,
          repository.directory,
        ),
      ).toEqual({
        selected: ["workspace-permissions"],
        gaps: { hub: [gap], canvas: [] },
      })
    })

    it("selects every discovered journey for shared recording inputs", () => {
      const repository = fixture()
      writeJourney(repository, "hub-local-sign-in", ["hub/server/domains/authentication/"])
      writeJourney(repository, "canvas-controls", ["hub/client/features/prototype-controls/"])
      writeJourney(repository, "custom-build-preview", ["hub/server/features/build-preview/"])
      const head = repository.commit()

      expect(
        selectJourneys(
          ["hub/test/flows/record-flow/index.ts"],
          head,
          repository.directory,
        ).selected.toSorted(),
      ).toEqual(["canvas-controls", "custom-build-preview", "hub-local-sign-in"])
    })

    it("selects a journey when its flow or coverage sidecar changes", () => {
      const repository = fixture()
      writeJourney(repository, "custom-workspace", ["hub/server/features/workspace/"])
      const head = repository.commit()

      for (const path of [
        "hub/test/flows/custom-workspace.flow.ts",
        "hub/test/flows/custom-workspace.coverage.json",
      ]) {
        expect(selectJourneys([path], head, repository.directory)).toEqual({
          selected: ["custom-workspace"],
          gaps: { hub: [], canvas: [] },
        })
      }
    })

    it("reads journey coverage from the PR head rather than the base or worktree", () => {
      const repository = fixture()
      const id = "pr-defined-journey"
      const sidecar = `hub/test/flows/${id}.coverage.json`
      writeJourney(repository, id, ["hub/server/base-only/"])
      repository.commit()
      repository.git("checkout", "-b", "pr")
      repository.write(
        sidecar,
        `${JSON.stringify({
          id,
          paths: ["hub/server/head-only/"],
        })}\n`,
      )
      const head = repository.commit()
      repository.write(
        sidecar,
        `${JSON.stringify({
          id,
          paths: ["hub/server/worktree-only/"],
        })}\n`,
      )

      expect(
        selectJourneys(["hub/server/head-only/sign-in.ts"], head, repository.directory),
      ).toEqual({
        selected: [id],
        gaps: { hub: [], canvas: [] },
      })
    })

    it("throws a clear error for malformed coverage metadata", () => {
      const repository = fixture()
      repository.write("hub/test/flows/broken.flow.ts")
      repository.write("hub/test/flows/broken.coverage.json", "{not json")
      const head = repository.commit()

      expect(() => selectJourneys([], head, repository.directory)).toThrow(
        /coverage|metadata|json/i,
      )
    })

    it("throws a clear error when coverage metadata declares no flow", () => {
      const repository = fixture()
      repository.write(
        "hub/test/flows/missing.coverage.json",
        `${JSON.stringify({ id: "missing", paths: ["hub/server/"] })}\n`,
      )
      const head = repository.commit()

      expect(() => selectJourneys([], head, repository.directory)).toThrow(/flow/i)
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

  it("runs both job sets on pushes and skips unaffected job steps on pull requests", () => {
    const repository = fixture()
    repository.write("docs/guide.md")
    const head = repository.commit()
    const run = workflowChangeRunner(repository)

    expect(run("changes", "push", head)).toBe("hub=true\ncanvas=true\n")
    expect(run("changes", "pull_request", head)).toBe("hub=false\ncanvas=false\n")
    expect(run("journeys", "pull_request", head)).toContain(
      'journeys=[]\njourney_gaps={"hub":[],"canvas":[]}\n',
    )
  })

  it("reports invalid journey coverage without changing required job selection", () => {
    const repository = fixture()
    repository.write("hub/test/flows/broken.coverage.json", "{not json")
    const head = repository.commit()
    const run = workflowChangeRunner(repository)

    expect(run("changes", "pull_request", head)).toBe("hub=true\ncanvas=false\n")
    expect(() => run("journeys", "pull_request", head)).toThrow(/Invalid JSON in journey coverage/)
  })
})
