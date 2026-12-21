import { execFileSync, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"

import { afterEach, describe, expect, it } from "vitest"

const cli = join(import.meta.dirname, "index.ts")
const file = "scripts/demo.test.mjs"
const source = "scripts/label.mjs"
const test = "keeps the [draft] label"
const assertion = "saved label should remain Draft"
const request = { project: "scripts", file, test, assertion }
const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function repository() {
  const cwd = mkdtempSync(join(tmpdir(), "replica-regression-test-"))
  directories.push(cwd)
  const summaryPath = join(cwd, ".git/replay-summary.md")

  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Replay test",
        "-c",
        "user.email=replay@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd, encoding: "utf8", stdio: "pipe" },
    ).trim()
  git("init", "-b", "main")

  const write = (path: string, contents: string) => {
    const destination = join(cwd, path)
    mkdirSync(dirname(destination), { recursive: true })
    writeFileSync(destination, contents)
  }
  const commit = (message: string) => {
    git("add", ".")
    git("commit", "-m", message)
    return git("rev-parse", "HEAD")
  }
  const replay = (base: string, head: string, body: string) => {
    const eventPath = join(cwd, ".git/replay-event.json")
    writeFileSync(
      eventPath,
      JSON.stringify({ pull_request: { body, base: { sha: base }, head: { sha: head } } }),
    )
    const result = spawnSync(process.execPath, [cli], {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_STEP_SUMMARY: summaryPath,
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_REPOSITORY: "replay-fixture/labels",
        GITHUB_RUN_ID: "123",
      },
      timeout: 20_000,
    })
    if (result.error) throw result.error
    const report = JSON.parse(result.stdout)
    expect(result.status, result.stderr).toBe(
      ["observed", "not-requested"].includes(report.status) ? 0 : 1,
    )
    return report
  }

  return { git, write, commit, replay, readSummary: () => readFileSync(summaryPath, "utf8") }
}

function evidence(
  record: typeof request & { fixtures?: string[]; runs?: number; rationale?: string } = request,
) {
  return `## Fix a saved label\n\n<!-- regression-evidence:v1 -->\n${JSON.stringify(record)}\n<!-- /regression-evidence -->`
}

function labelTest(extra = "", expected = '"Draft"') {
  return `
import assert from "node:assert/strict"
import { test } from "node:test"
import { readLabel } from "./label.mjs"

test(${JSON.stringify(test)}, () => {
  assert.equal(readLabel(), ${expected}, ${JSON.stringify(assertion)})
})
${extra}
`
}

describe("replaying regression evidence", () => {
  it("runs only the exact case against the merge base and PR head", () => {
    const repo = repository()
    repo.write(source, 'export const readLabel = () => "Untitled"\n')
    const before = repo.commit("Keep the faulty label")

    repo.git("switch", "-c", "fix-label")
    repo.write(source, 'export const readLabel = () => "Draft"\n')
    const fixture = "scripts/fixtures/label.mjs"
    repo.write(fixture, 'export const draft = "Draft"\n')
    repo.write(
      file,
      labelTest(
        `
import { draft } from "./fixtures/label.mjs"

test("keeps the [draft] label when publishing", () => {
  assert.fail("publishing is not part of this regression")
})
`,
        "draft",
      ),
    )
    const head = repo.commit("Fix the saved label and add the regression test")

    repo.git("switch", "main")
    repo.write(source, 'export const readLabel = () => "Draft"\n')
    const base = repo.commit("Change the label independently on the base branch")

    const report = repo.replay(base, head, evidence({ ...request, fixtures: [fixture] }))

    expect(report).toMatchObject({ status: "observed", before, head })
    expect(report.beforeResults).toEqual([
      expect.objectContaining({ outcome: "defect", detail: expect.stringContaining(assertion) }),
    ])
    expect(report.headResults).toEqual([expect.objectContaining({ outcome: "pass" })])
    expect(repo.readSummary()).toContain(
      "Assertion excerpt observed before; passed at the fixed head",
    )
    expect(repo.git("rev-parse", "HEAD")).toBe(base)
    expect(repo.git("status", "--porcelain")).toBe("")
  })

  it("passes a pull request without a regression evidence record", () => {
    const repo = repository()
    repo.write(source, 'export const readLabel = () => "Draft"\n')
    const base = repo.commit("Add the label")
    repo.write(file, labelTest())
    const head = repo.commit("Add a label test")

    const report = repo.replay(base, head, "## Fix a saved label")

    expect(report.status).toBe("not-requested")
  })

  it("does not mistake a module setup error for the named assertion", () => {
    const repo = repository()
    repo.write(
      source,
      `throw new Error(${JSON.stringify(assertion)})\nexport const readLabel = () => "Untitled"\n`,
    )
    const before = repo.commit("Fail to load the label module")
    repo.write(source, 'export const readLabel = () => "Draft"\n')
    repo.write(file, labelTest())
    const head = repo.commit("Make the label module load")

    const report = repo.replay(before, head, evidence())

    expect(report.status).toBe("blocked")
    expect(report.beforeResults).toEqual([expect.objectContaining({ outcome: "blocked" })])
  })

  it.each(["AssertionError: ", "AssertionError [ERR_ASSERTION]: "])(
    "observes an assertion excerpt starting with %j",
    (prefix) => {
      const repo = repository()
      repo.write(source, 'export const readLabel = () => "Untitled"\n')
      const before = repo.commit("Keep the faulty label")
      repo.write(source, 'export const readLabel = () => "Draft"\n')
      repo.write(file, labelTest())
      const head = repo.commit("Fix the label")

      const report = repo.replay(
        before,
        head,
        evidence({ ...request, assertion: `${prefix}${assertion}` }),
      )

      expect(report.status).toBe("observed")
    },
  )

  it.each([
    "label is lost on reload",
    "AssertionError: label should remain Draft",
    "AssertionError: ",
  ])("blocks %j when it does not identify the reported defect", (unmatched) => {
    const repo = repository()
    repo.write(source, 'export const readLabel = () => "Untitled"\n')
    const before = repo.commit("Keep the faulty label")
    repo.write(source, 'export const readLabel = () => "Draft"\n')
    repo.write(file, labelTest())
    const head = repo.commit("Fix the label")

    const report = repo.replay(before, head, evidence({ ...request, assertion: unmatched }))

    expect(report.status).toBe("blocked")
    expect(report.beforeResults).toEqual([expect.objectContaining({ outcome: "blocked" })])
  })

  it("rejects a production module listed as a test fixture", () => {
    const repo = repository()
    repo.write(source, 'export const readLabel = () => "Untitled"\n')
    const before = repo.commit("Keep the faulty label")
    repo.write(source, 'export const readLabel = () => "Draft"\n')
    repo.write(file, labelTest())
    const head = repo.commit("Fix the label")

    const report = repo.replay(before, head, evidence({ ...request, fixtures: [source] }))

    expect(report.status).toBe("blocked")
    expect(report.beforeResults ?? []).toEqual([])
    expect(report.headResults ?? []).toEqual([])
  })

  it("reports all attempts and separates fewer failures from a clean fixed head", () => {
    const repo = repository()
    repo.write(source, 'export const readLabel = () => "Untitled"\n')
    const before = repo.commit("Keep the faulty label")
    repo.write(
      source,
      `import { existsSync, writeFileSync } from "node:fs"
export const readLabel = () => {
  const previous = existsSync("checked-label")
  writeFileSync("checked-label", "")
  return previous ? "Draft" : "Untitled"
}
`,
    )
    repo.write(file, labelTest())
    const head = repo.commit("Reduce label failures, but do not eliminate them")

    const report = repo.replay(
      before,
      head,
      evidence({ ...request, runs: 2, rationale: "Exercise first and repeated reads" }),
    )

    expect(report.status).toBe("comparison")
    expect(report.beforeResults.map(({ outcome }: { outcome: string }) => outcome)).toEqual([
      "defect",
      "defect",
    ])
    expect(report.headResults.map(({ outcome }: { outcome: string }) => outcome)).toEqual([
      "defect",
      "pass",
    ])
  })
})

describe("classifying Vitest results", () => {
  it.each([
    ["test body", "", `expect("Untitled").toBe("Draft")`, true],
    [
      "setup hook",
      `beforeEach(() => expect("Untitled").toBe("Draft"))`,
      `expect("Draft").toBe("Draft")`,
      false,
    ],
    [
      "async setup hook followed by successful teardown",
      `beforeEach(() => Promise.resolve().then(() => expect("Untitled").toBe("Draft")))
afterEach(() => {})`,
      `throw new Error("the test body should not run")`,
      false,
    ],
  ])("distinguishes an assertion in the %s", (_description, setup, body, assertion) => {
    const cwd = mkdtempSync(join(tmpdir(), "replica-vitest-reporter-"))
    directories.push(cwd)
    const report = join(cwd, "result.json")
    writeFileSync(
      join(cwd, "label.test.ts"),
      `${setup}
describe("saved labels", () => {
  it("keeps the draft label", () => { ${body} })
})
`,
    )
    const result = spawnSync(
      process.execPath,
      [
        resolve(import.meta.dirname, "../node_modules/vitest/vitest.mjs"),
        "run",
        "label.test.ts",
        "--globals",
        "--testNamePattern",
        "^saved labels > keeps the draft label$",
        "--reporter",
        join(import.meta.dirname, "vitest-reporter.mjs"),
      ],
      { cwd, env: { ...process.env, REPLICA_REPLAY_RESULT: report }, encoding: "utf8" },
    )

    const observed = readFileSync(report, "utf8")
    expect(result.status, `${result.stderr}\n${observed}`).toBe(1)
    expect(JSON.parse(observed)).toMatchObject({
      tests: [{ name: "saved labels > keeps the draft label", state: "failed", assertion }],
    })
  })
})
