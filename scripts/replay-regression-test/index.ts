import { spawnSync } from "node:child_process"
import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const opening = "<!-- regression-evidence:v1 -->"
const closing = "<!-- /regression-evidence -->"
const here = dirname(fileURLToPath(import.meta.url))
const sha = /^[a-f0-9]{40}$/
const testFile = /(?:\.(?:test|node-test|spec)\.[cm]?[jt]sx?|\.e2e\.mjs)$/
const timeout = 120_000
const env: NodeJS.ProcessEnv = { ...process.env, CI: "true", DOTENV_CONFIG_PATH: "/dev/null" }
for (const key of [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GITHUB_ENV",
  "GITHUB_OUTPUT",
  "GITHUB_PATH",
  "GITHUB_STEP_SUMMARY",
]) {
  delete env[key]
}

const projects = {
  hub: { directory: "hub", dependencies: ["hub", "packages/learning"], vitest: true },
  canvas: {
    directory: "hub",
    source: ".github/extensions/replica-prototype",
    dependencies: ["hub", "packages/learning"],
  },
  build: { directory: "actions/build", dependencies: ["actions/build"] },
  learning: { directory: "packages/learning", dependencies: ["packages/learning"] },
  review: { directory: "packages/review", dependencies: ["packages/review"], vitest: true },
  coreai: { directory: "starters/coreai", dependencies: ["starters/coreai"], vitest: true },
  minimal: { directory: "starters/minimal", dependencies: ["starters/minimal"], vitest: true },
  scripts: { directory: "scripts", dependencies: ["scripts"], vitest: true },
  infrastructure: { directory: "infrastructure", dependencies: ["infrastructure"], vitest: true },
  welcome: { directory: "welcome", dependencies: [] },
} satisfies Record<
  string,
  { directory: string; source?: string; dependencies: string[]; vitest?: boolean }
>

type Project = keyof typeof projects
type Request = {
  project: Project
  file: string
  test: string
  assertion: string
  before?: string
  fixtures: string[]
  runs: number
  rationale?: string
}
type Result = { outcome: "pass" | "defect" | "blocked"; detail: string }
type Report = {
  status: "not-requested" | "observed" | "blocked" | "comparison"
  reason?: string
  request?: Request
  before?: string
  head?: string
  command?: string[]
  directory?: string
  beforeResults: Result[]
  headResults: Result[]
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}

function excerpt(value: string) {
  return value.trim().slice(0, 3_000)
}

function revision(value: unknown): string {
  if (typeof value !== "string" || !sha.test(value)) throw new Error("Expected a full commit SHA")
  return value
}

function parseRequest(body: string): Request | undefined {
  const marker = body.indexOf("<!-- regression-evidence")
  if (marker === -1 && !body.includes(closing)) return
  const tail = body.slice(marker + opening.length)
  const end = tail.indexOf(closing)
  if (
    marker === -1 ||
    !body.startsWith(opening, marker) ||
    end === -1 ||
    tail.includes("<!-- regression-evidence") ||
    tail.indexOf(closing, end + closing.length) !== -1 ||
    body.slice(0, marker).includes(closing)
  ) {
    throw new Error("Use one complete regression-evidence:v1 record")
  }
  const data: unknown = JSON.parse(tail.slice(0, end))
  if (
    !object(data) ||
    !text(data.project) ||
    !Object.hasOwn(projects, data.project) ||
    !text(data.file) ||
    !text(data.test) ||
    !text(data.assertion) ||
    (data.fixtures !== undefined &&
      (!Array.isArray(data.fixtures) || !data.fixtures.every(text))) ||
    Object.keys(data).some(
      (key) =>
        ![
          "project",
          "file",
          "test",
          "assertion",
          "before",
          "fixtures",
          "runs",
          "rationale",
        ].includes(key),
    )
  ) {
    throw new Error(
      "Provide a supported project, file, exact test name, assertion excerpt and optional fixture paths",
    )
  }
  const runs = data.runs === undefined ? 1 : data.runs
  if (
    typeof runs !== "number" ||
    !Number.isSafeInteger(runs) ||
    runs < 1 ||
    (data.rationale !== undefined && !text(data.rationale)) ||
    (runs > 1 && !text(data.rationale))
  ) {
    throw new Error("Provide a positive run count and a rationale for repeated runs")
  }
  return {
    project: data.project as Project,
    file: data.file,
    test: data.test,
    assertion: data.assertion,
    before: data.before === undefined ? undefined : revision(data.before),
    fixtures: data.fixtures ?? [],
    runs,
    rationale: data.rationale,
  }
}

function command(cwd: string, executable: string, args: string[], limit = timeout) {
  return spawnSync(executable, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: limit,
    maxBuffer: 8 * 1024 * 1024,
  })
}

function checked(cwd: string, executable: string, args: string[], limit?: number) {
  const run = command(cwd, executable, args, limit)
  if (run.error || run.status !== 0) {
    throw new Error(
      `${executable} ${args.join(" ")} failed: ${run.error?.message ?? (excerpt(run.stderr) || excerpt(run.stdout) || run.signal || run.status)}`,
    )
  }
  return run.stdout
}

function overlay(head: string, before: string, path: string, fixture: boolean) {
  const segments = path.split("/")
  if (
    !segments.every((part) => /^(?!\.{1,2}$)[a-zA-Z0-9_.-]+$/.test(part)) ||
    (fixture && !/(?:^|\/)(?:__fixtures__|fixtures?|testdata)(?:\/|$)/.test(dirname(path))) ||
    (!fixture && !testFile.test(path))
  ) {
    throw new Error(`Not an eligible test-only path: ${path}`)
  }
  const tracked = checked(head, "git", [
    "ls-tree",
    "--full-tree",
    "HEAD",
    "--",
    `:(literal)${path}`,
  ])
  if (!/^100(?:644|755) blob /.test(tracked))
    throw new Error(`Not a regular tracked test file: ${path}`)

  let destination = before
  for (const [index, segment] of segments.entries()) {
    destination = join(destination, segment)
    const stat = lstatSync(destination, { throwIfNoEntry: false })
    if (stat && (index === segments.length - 1 ? !stat.isFile() : !stat.isDirectory())) {
      throw new Error(`Not a regular destination for test file: ${path}`)
    }
  }
  mkdirSync(dirname(destination), { recursive: true })
  const contents = readFileSync(join(head, path))
  writeFileSync(destination, contents)
  return contents
}

function runner(request: Request) {
  const project: { directory: string; source?: string; dependencies: string[]; vitest?: boolean } =
    projects[request.project]
  const source = project.source ?? project.directory
  if (![request.file, ...request.fixtures].every((file) => file.startsWith(`${source}/`))) {
    throw new Error(`Test and fixtures must be within ${source}/`)
  }
  const vitest = project.vitest === true && /\.([jt]sx?|e2e\.mjs)$/.test(request.file)
  const cwd = project.directory
  const file = relative(cwd, request.file)
  const pattern = `^${request.test.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
  const options =
    request.project === "hub"
      ? request.file.endsWith(".e2e.mjs")
        ? ["--project", "canvas-e2e"]
        : ["--project", "node", "--project", "browser"]
      : []
  const args = vitest
    ? [
        "node_modules/vitest/vitest.mjs",
        "run",
        file,
        ...options,
        "--testNamePattern",
        pattern,
        "--retry=0",
        "--maxWorkers=1",
        "--reporter",
        join(here, "vitest-reporter.mjs"),
      ]
    : [
        "--test",
        "--test-name-pattern",
        pattern,
        "--test-reporter",
        join(here, "node-reporter.mjs"),
        file,
      ]
  const dependencies = vitest || request.project !== "scripts" ? project.dependencies : []
  return { cwd, args, dependencies, vitest }
}

function matchesAssertion(detail: string, assertion: string, vitest: boolean) {
  if (detail.includes(assertion)) return true

  const prefixes = vitest
    ? ["AssertionError: "]
    : ["AssertionError: ", "AssertionError [ERR_ASSERTION]: "]
  return prefixes.some((prefix) => {
    if (!assertion.startsWith(prefix)) return false
    const message = assertion.slice(prefix.length)
    return text(message) && detail.startsWith(message)
  })
}

function runTest(
  checkout: string,
  selection: ReturnType<typeof runner>,
  request: Request,
  resultPath: string,
): Result {
  rmSync(resultPath, { force: true })
  const run = spawnSync(process.execPath, selection.args, {
    cwd: join(checkout, selection.cwd),
    env: { ...env, REPLICA_REPLAY_RESULT: resultPath },
    encoding: "utf8",
    timeout,
    maxBuffer: 8 * 1024 * 1024,
  })
  const blocked = (detail: string): Result => ({ outcome: "blocked", detail: excerpt(detail) })
  if (run.error || (run.status !== 0 && run.status !== 1)) {
    return blocked(run.error?.message ?? `Test process exited with ${run.signal ?? run.status}`)
  }
  let result: unknown
  try {
    result = JSON.parse(readFileSync(resultPath, "utf8"))
  } catch (error) {
    return blocked(`No usable runner result: ${String(error)}\n${run.stderr || run.stdout}`)
  }
  if (!object(result) || !Array.isArray(result.tests) || !Array.isArray(result.errors)) {
    return blocked("Invalid runner report")
  }
  if (result.errors.length) return blocked(`Runner or setup error: ${result.errors.join("\n")}`)
  if (!result.tests.every(object)) return blocked("Invalid test case in runner report")
  const active = result.tests.filter((test) => test.state !== "skipped")
  if (
    active.length !== 1 ||
    active[0].name !== request.test ||
    active[0].file !== resolve(checkout, request.file)
  ) {
    return blocked(
      `Expected exactly one completed case named ${request.test}; found ${active.map((test) => test.name).join(", ") || "none"}`,
    )
  }
  const test = active[0]
  if (run.status === 0 && test.state === "passed") return { outcome: "pass", detail: request.test }
  if (
    run.status === 1 &&
    test.state === "failed" &&
    test.assertion === true &&
    typeof test.detail === "string" &&
    matchesAssertion(test.detail, request.assertion, selection.vitest)
  ) {
    return { outcome: "defect", detail: excerpt(test.detail) }
  }
  return blocked(`Case did not pass or report the expected assertion: ${test.detail ?? test.state}`)
}

function replay(request: Request, base: string, head: string, report: Report) {
  const root = checked(process.cwd(), "git", ["rev-parse", "--show-toplevel"]).trim()
  const before = request.before ?? revision(checked(root, "git", ["merge-base", base, head]).trim())
  report.before = before
  if (before === head) throw new Error("Pre-fix and fixed revisions must differ")
  checked(root, "git", ["merge-base", "--is-ancestor", before, head])
  const selection = runner(request)
  report.command = ["node", ...selection.args]
  report.directory = selection.cwd

  const temp = mkdtempSync(join(realpathSync(tmpdir()), "replica-regression-"))
  const worktrees: string[] = []
  try {
    // Both paths start with the committed revision, not the current workspace.
    for (const [name, commit] of [
      ["before", before],
      ["head", head],
    ]) {
      const path = join(temp, name)
      checked(root, "git", ["worktree", "add", "--quiet", "--detach", path, commit])
      worktrees.push(path)
    }
    const [beforePath, headPath] = worktrees
    const files = new Map([
      [request.file, overlay(headPath, beforePath, request.file, false)],
      ...request.fixtures.map((file): [string, Buffer] => [
        file,
        overlay(headPath, beforePath, file, true),
      ]),
    ])
    for (const path of worktrees) {
      for (const dependency of selection.dependencies) {
        checked(
          join(path, dependency),
          "npm",
          ["ci", "--engine-strict", ...(dependency === "hub" ? [] : ["--ignore-scripts"])],
          360_000,
        )
      }
    }
    const deadline = Date.now() + 8 * 60_000
    for (let i = 0; i < request.runs; i++) {
      if (Date.now() > deadline)
        throw new Error("The requested sample could not complete within the replay time limit")
      const resultPath = join(temp, "result.json")
      for (const [path, results] of [
        [beforePath, report.beforeResults],
        [headPath, report.headResults],
      ] as const) {
        for (const [file, contents] of files) {
          if (!readFileSync(join(path, file)).equals(contents)) {
            throw new Error(`Test or fixture changed during replay: ${file}`)
          }
        }
        results.push(runTest(path, selection, request, resultPath))
      }
      if (
        [report.beforeResults.at(-1), report.headResults.at(-1)].some(
          (r) => r?.outcome === "blocked",
        )
      ) {
        throw new Error("At least one revision did not produce a usable focused test result")
      }
    }
    const failures = (results: Result[]) =>
      results.filter((result) => result.outcome === "defect").length
    const beforeFailures = failures(report.beforeResults)
    const headFailures = failures(report.headResults)
    if (beforeFailures === 0)
      throw new Error("The pre-fix run did not observe the expected assertion")
    if (headFailures === 0) {
      report.status = "observed"
    } else if (request.runs > 1 && headFailures < beforeFailures) {
      report.status = "comparison"
      report.reason =
        "Fewer failures at the fixed head, but the assertion still failed; review the comparison"
    } else {
      throw new Error("The fixed head did not demonstrate an improvement")
    }
  } finally {
    for (const path of worktrees) checked(root, "git", ["worktree", "remove", "--force", path])
    rmSync(temp, { recursive: true, force: true })
  }
}

const report: Report = { status: "not-requested", beforeResults: [], headResults: [] }
try {
  const event: unknown = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? "", "utf8"))
  if (!object(event) || !object(event.pull_request))
    throw new Error("Expected a pull request event")
  const { base, head, body } = event.pull_request
  if (!object(base) || !object(head) || (body !== null && typeof body !== "string")) {
    throw new Error("Invalid pull request event")
  }
  report.head = revision(head.sha)
  const request = parseRequest(body ?? "")
  if (request) {
    report.request = request
    replay(request, revision(base.sha), report.head, report)
  }
} catch (error) {
  report.status = "blocked"
  report.reason = error instanceof Error ? excerpt(error.message) : String(error)
}

console.log(JSON.stringify(report))
if (process.env.GITHUB_STEP_SUMMARY) {
  const counts = (results: Result[]) =>
    `${results.filter((result) => result.outcome === "defect").length} assertion failures / ${results.length} runs`
  const status = {
    "not-requested": "No replay requested",
    blocked: "Evidence blocked",
    comparison: "Intermittent comparison needs review",
    observed: "Assertion excerpt observed before; passed at the fixed head",
  }[report.status]
  const escape = (value: string) =>
    value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  const run = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
  const sample = (results: Result[]) =>
    [...new Set(results.map((result) => result.outcome))].map((outcome) =>
      results.find((result) => result.outcome === outcome),
    )
  const summary = {
    ...report,
    beforeResults: sample(report.beforeResults),
    headResults: sample(report.headResults),
  }
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `## Regression replay: ${status}\n\n[Actions run](${run})\n\n` +
      (report.request
        ? `Pre-fix: ${counts(report.beforeResults)}. Fixed head: ${counts(report.headResults)}.\n\n`
        : "") +
      `Reviewers decide whether the results show the reported defect. If replay is impractical, follow the [regression-test exception process](${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/blob/${report.head ?? "main"}/docs/testing-and-review.md#regression-tests-for-bug-fixes).\n\n` +
      `<pre>${escape(JSON.stringify(summary, null, 2))}</pre>\n`,
  )
}
if (report.status !== "observed" && report.status !== "not-requested") process.exitCode = 1
