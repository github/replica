import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import type { Job, Step, Workflow } from "../types.ts"

const image = "ghcr.io/github/replica-hub"
const expression = (value: unknown) =>
  String(value ?? "")
    .trim()
    .replace(/^\$\{\{\s*|\s*\}\}$/g, "")
    .trim()

function actionStep(job: Job, action: string): Step {
  const steps = job.steps?.filter((step) => step.uses?.startsWith(`${action}@`)) ?? []
  assert.equal(steps.length, 1, `Expected exactly one ${action} step`)
  return steps[0]
}

function namedStep(job: Job, name: string): Step {
  const step = job.steps?.find((candidate) => candidate.name === name)
  assert(step?.run, `Release workflow must keep the "${name}" step`)
  return step
}

let windowsBash: string | undefined
function bashCommand() {
  if (process.platform !== "win32") return "bash"
  // Use Git for Windows' Bash rather than whichever bash.exe is first on PATH.
  const gitCore = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim()
  windowsBash ??= resolve(gitCore, "..", "..", "..", "bin", "bash.exe")
  return windowsBash
}

// Bash converts the host PATH to its own format, so prepend the fake commands inside Bash.
const fakeCommands = `bin=$REPLICA_FAKE_BIN
if [[ $OSTYPE == cygwin* || $OSTYPE == msys* ]]; then bin=$(cygpath -u -- "$bin"); fi
PATH="$bin:$PATH"
`

function bash(script: string, env: Record<string, string>, bin: string) {
  return spawnSync(
    bashCommand(),
    ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", fakeCommands + script],
    {
      encoding: "utf8",
      env: { ...env, PATH: process.env.PATH ?? "", REPLICA_FAKE_BIN: bin },
    },
  )
}

/** Checks the Hub release workflow's wiring, then runs its shell steps against fake git and docker commands. */
export function checkReleaseWorkflow(workflow: Workflow): number {
  assert.deepEqual(
    workflow.on,
    { release: { types: ["published"] } },
    "Hub releases must start only from published GitHub Releases",
  )
  assert.deepEqual(
    workflow.permissions,
    { contents: "read", packages: "write" },
    "Hub releases need only repository read and package write access",
  )
  assert.deepEqual(
    workflow.concurrency,
    { group: "hub-release", "cancel-in-progress": false },
    "Hub releases must run one at a time without cancelling a running release",
  )
  assert.deepEqual(Object.keys(workflow.jobs).sort(), ["build", "prepare", "publish"])
  const { prepare, build, publish } = workflow.jobs
  assert.equal(
    expression(prepare.if),
    "startsWith(github.event.release.tag_name, 'hub-v')",
    "Only hub-v releases may publish the Hub image",
  )
  for (const job of [prepare, build, publish])
    assert(
      job.steps?.every((step) => !step.uses || /@[a-f0-9]{40}$/.test(step.uses)),
      "Release actions must use immutable commit SHAs",
    )

  const checkoutRefs = [
    [prepare, "github.sha", "Preparation must check out the release event's commit"],
    [build, "needs.prepare.outputs.revision", "Image builds must check out the prepared revision"],
  ] as const
  for (const [job, ref, message] of checkoutRefs) {
    const checkout = actionStep(job, "actions/checkout")
    assert.equal(expression(checkout.with?.ref), ref, message)
    assert.equal(checkout.with?.["persist-credentials"], false, "Release checkouts keep no token")
  }

  const version = namedStep(prepare, "Read release version")
  assert(version.id, "Preparation must identify the release version step")
  assert.equal(expression(version.env?.RELEASE_TAG), "github.event.release.tag_name")
  assert.equal(expression(version.env?.RELEASE_PRERELEASE), "github.event.release.prerelease")
  const metadata = actionStep(prepare, "docker/metadata-action")
  assert.equal(metadata.with?.images, image, "Release metadata must name the Hub image")
  assert.equal(metadata.with?.flavor, "latest=false", "Only the release policy may add latest")
  const value = "value=${{ steps.release.outputs.version }}"
  const when = (output: string) => `enable=\${{ steps.release.outputs.${output} == 'true' }}`
  assert.deepEqual(
    String(metadata.with?.tags).trim().split("\n"),
    [
      `type=semver,pattern={{version}},${value}`,
      `type=semver,pattern={{major}}.{{minor}},${value},${when("move_minor")}`,
      `type=semver,pattern={{major}},${value},${when("move_major")}`,
      `type=raw,value=latest,${when("move_latest")}`,
    ],
    "Shared image tags must move only to the newest stable release in their line",
  )
  for (const output of ["version", "stable", "revision", "tags", "labels"]) {
    const source: string | undefined =
      output === "tags" || output === "labels" ? metadata.id : version.id
    assert.equal(
      expression(prepare.outputs?.[output]),
      `steps.${source}.outputs.${output}`,
      `Preparation must expose ${output} from its producing step`,
    )
  }

  actionStep(build, "docker/login-action")
  actionStep(build, "docker/setup-buildx-action")
  actionStep(publish, "docker/login-action")
  actionStep(publish, "docker/setup-buildx-action")
  const imageBuild = actionStep(build, "docker/build-push-action")
  assert.equal(imageBuild.id, "build", "Release image build must expose its digest")
  const options = imageBuild.with ?? {}
  assert(
    options.context === "." && options.file === "hub/Dockerfile" && !options["build-contexts"],
    "Release images must build like deployments: repository root context and hub/Dockerfile",
  )
  assert.equal(options.platforms, "linux/${{ matrix.architecture }}")
  assert.equal(build["runs-on"], "${{ matrix.runner }}", "Build each architecture natively")
  assert.deepEqual(
    build.strategy?.matrix.include,
    [
      { architecture: "amd64", runner: "ubuntu-latest" },
      { architecture: "arm64", runner: "ubuntu-24.04-arm" },
    ],
    "Release images must cover amd64 and arm64 on native runners",
  )
  assert.equal(expression(options.labels), "needs.prepare.outputs.labels")
  assert(!("tags" in options), "Architecture builds must not publish release tags")
  assert.deepEqual(
    String(options.outputs)
      .split(",")
      .map((value) => value.trim())
      .sort(),
    [
      "type=image",
      `name=${image}`,
      "push-by-digest=true",
      "name-canonical=true",
      "push=true",
    ].sort(),
    "Architecture images must publish only canonical digest references",
  )
  const upload = actionStep(build, "actions/upload-artifact").with ?? {}
  assert.equal(upload.name, "image-digest-${{ matrix.architecture }}")
  assert(String(upload.path).includes("runner.temp") && String(upload.path).endsWith("/digests/*"))
  const exportStep = namedStep(build, "Export image digest")
  assert.equal(expression(exportStep.env?.IMAGE_DIGEST), "steps.build.outputs.digest")
  const download = actionStep(publish, "actions/download-artifact").with ?? {}
  assert.equal(download.pattern, "image-digest-*")
  assert(
    String(download.path).includes("runner.temp") && String(download.path).endsWith("/digests"),
  )
  assert.notEqual(download["merge-multiple"], true, "Keep architecture artifacts separate")
  const publishStep = namedStep(publish, "Publish multiarchitecture image")
  assert.equal(expression(publishStep.env?.IMAGE_TAGS), "needs.prepare.outputs.tags")

  const directory = mkdtempSync(join(tmpdir(), "check-hub-release-"))
  try {
    return runShellCases(directory, version.run!, exportStep.run!, publishStep.run!)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

function runShellCases(directory: string, version: string, exportDigest: string, publish: string) {
  const bin = join(directory, "bin")
  mkdirSync(bin)
  const revision = "0123456789abcdef0123456789abcdef01234567"
  writeFileSync(
    join(bin, "git"),
    `#!/bin/bash
case "$*" in
  'rev-parse HEAD') printf '%s\\n' '${revision}' ;;
  'ls-remote --tags --refs origin refs/tags/hub-v*') printf '%s' "$RELEASED_TAGS" ;;
  *) exit 99 ;;
esac
`,
  )
  writeFileSync(
    join(bin, "docker"),
    `#!/bin/bash\nprintf '%s\\0' "$@" '__END__' >> "$DOCKER_ARGS"\n`,
  )
  for (const name of ["git", "docker"]) chmodSync(join(bin, name), 0o755)
  let cases = 0

  const readVersion = (tag: string, prerelease: string, released = "") => {
    const output = join(directory, "version-output")
    writeFileSync(output, "")
    const env = { RELEASE_TAG: tag, RELEASE_PRERELEASE: prerelease, GITHUB_OUTPUT: output }
    const result = bash(version, { ...env, RELEASED_TAGS: released }, bin)
    const values: Record<string, string> = Object.fromEntries(
      readFileSync(output, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("=", 2)),
    )
    return { status: result.status, values }
  }

  for (const [tag, prerelease, valid] of [
    ["hub-v1.2.3", "false", true],
    ["hub-v0.0.0", "false", true],
    ["hub-v2.0.0-rc.1", "true", true],
    ["hub-v2.0.0-0.alpha-1", "true", true],
    ["hub-v1.2.3", "true", false],
    ["hub-v2.0.0-rc.1", "false", false],
    ["hub-v01.2.3", "false", false],
    ["hub-v1.2.3-rc.01", "true", false],
    ["hub-v1.2.3+build", "false", false],
    ["v1.2.3", "false", false],
    ["hub-v1.2", "false", false],
    ["hub-v1.2.3-", "true", false],
    ["hub-v1.2.3", "invalid", false],
  ] as const) {
    const { status, values } = readVersion(tag, prerelease)
    assert.equal(status === 0, valid, `Release version ${tag}/${prerelease}`)
    const stable = String(prerelease === "false")
    assert.deepEqual(
      values,
      valid
        ? {
            stable,
            version: tag.slice(5),
            revision,
            move_latest: stable,
            move_major: stable,
            move_minor: stable,
          }
        : {},
      `Release version ${tag}/${prerelease}: outputs`,
    )
    cases++
  }

  const tagRefs = (...versions: string[]) =>
    versions.map((name) => `${"f".repeat(40)}\trefs/tags/hub-v${name}\n`).join("")
  for (const [name, tag, released, latest, major, minor] of [
    ["first major release", "hub-v2.0.0", tagRefs("1.0.0", "1.0.1", "2.0.0"), true, true, true],
    ["numeric ordering", "hub-v2.0.10", tagRefs("2.0.9", "2.0.10"), true, true, true],
    ["prereleases ignored", "hub-v2.0.0", tagRefs("2.0.0", "2.1.0-rc.1"), true, true, true],
    ["rerun after a patch", "hub-v2.0.0", tagRefs("2.0.0", "2.0.1"), false, false, false],
    ["older minor patch", "hub-v2.0.2", tagRefs("2.0.1", "2.1.0"), false, false, true],
    ["older major patch", "hub-v1.0.2", tagRefs("1.0.1", "2.0.0"), false, true, true],
  ] as const) {
    const { status, values } = readVersion(tag, "false", released)
    assert.equal(status, 0, `Shared tags for ${name}`)
    assert.deepEqual(
      [values.move_latest, values.move_major, values.move_minor],
      [latest, major, minor].map(String),
      `Shared tags for ${name}`,
    )
    cases++
  }

  const digests = { amd64: "a".repeat(64), arm64: "b".repeat(64) }
  for (const digest of [
    `sha256:${digests.amd64}`,
    "",
    "sha256:short",
    `sha512:${"a".repeat(64)}`,
    `sha256:${"g".repeat(64)}`,
  ]) {
    const runner = join(directory, "export-runner")
    rmSync(runner, { recursive: true, force: true })
    const valid = digest === `sha256:${digests.amd64}`
    const result = bash(exportDigest, { RUNNER_TEMP: runner, IMAGE_DIGEST: digest }, bin)
    assert.equal(result.status === 0, valid, `Digest export ${JSON.stringify(digest)}`)
    const folder = join(runner, "digests")
    const files = existsSync(folder) ? readdirSync(folder) : []
    assert.deepEqual(files, valid ? [digests.amd64] : [], "Digest export writes one SHA-256 name")
    assert(files.every((file) => statSync(join(folder, file)).size === 0))
    cases++
  }

  const tags = ["1.2.3", "1.2", "1", "latest"].map((tag) => `${image}:${tag}`)
  for (const [name, overrides, imageTags, valid] of [
    ["stable release", {}, tags.join("\n"), true],
    ["prerelease", {}, `${image}:2.0.0-rc.1`, true],
    ["missing arm64", { arm64: [] }, tags.join("\n"), false],
    ["missing amd64", { amd64: [] }, tags.join("\n"), false],
    ["multiple digests", { arm64: ["b".repeat(64), "c".repeat(64)] }, tags.join("\n"), false],
    ["invalid digest", { arm64: ["not-a-digest"] }, tags.join("\n"), false],
    ["short digest", { amd64: ["a".repeat(63)] }, tags.join("\n"), false],
    ["missing tags", {}, undefined, false],
    ["empty tags", {}, "", false],
    ["leading blank tag", {}, `\n${tags.join("\n")}`, false],
    ["interior blank tag", {}, tags.join("\n\n"), false],
    ["trailing blank tag", {}, `${tags.join("\n")}\n`, false],
  ] as [string, Partial<Record<keyof typeof digests, string[]>>, string | undefined, boolean][]) {
    const runner = join(directory, "runner")
    rmSync(runner, { recursive: true, force: true })
    for (const [architecture, digest] of Object.entries(digests)) {
      const path = join(runner, "digests", `image-digest-${architecture}`)
      const files = overrides[architecture as keyof typeof digests] ?? [digest]
      if (!files.length) continue
      mkdirSync(path, { recursive: true })
      for (const file of files) writeFileSync(join(path, file), "")
    }
    const argsFile = join(directory, "docker-args")
    rmSync(argsFile, { force: true })
    const env: Record<string, string> = { RUNNER_TEMP: runner, DOCKER_ARGS: argsFile }
    if (imageTags !== undefined) env.IMAGE_TAGS = imageTags
    const result = bash(publish, env, bin)
    assert.equal(result.status === 0, valid, `Manifest publication with ${name}`)
    const args = existsSync(argsFile) ? readFileSync(argsFile, "utf8").split("\0").slice(0, -1) : []
    if (!valid) {
      assert.deepEqual(args, [], "Invalid tags or digests must fail before invoking Docker")
    } else {
      assert.deepEqual(args.slice(0, 3), ["buildx", "imagetools", "create"])
      assert.equal(args.filter((arg) => arg === "__END__").length, 1)
      const remaining = args.slice(3, -1)
      const actualTags: string[] = []
      const refs: string[] = []
      while (remaining.length) {
        const arg = remaining.shift()!
        if (arg === "--tag") actualTags.push(remaining.shift()!)
        else refs.push(arg)
      }
      assert.deepEqual(actualTags.sort(), imageTags!.split("\n").sort(), "Apply all prepared tags")
      assert.deepEqual(
        refs.sort(),
        Object.values(digests).map((digest) => `${image}@sha256:${digest}`),
        "Combine exactly both architecture digests",
      )
    }
    cases++
  }
  return cases
}
