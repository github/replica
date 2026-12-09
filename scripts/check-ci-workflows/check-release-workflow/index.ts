import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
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
import { join } from "node:path"

import type { Job, Step, Workflow } from "./types.ts"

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

function bash(script: string, env: Record<string, string>, bin: string) {
  return spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", script], {
    encoding: "utf8",
    env: { ...env, PATH: `${bin}:/usr/bin:/bin` },
  })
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
    [prepare, "github.event.release.tag_name", "Preparation must check out the release tag"],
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
  assert.deepEqual(
    build.strategy?.matrix.include?.map((entry) =>
      typeof entry === "object" ? entry.architecture : entry,
    ),
    ["amd64", "arm64"],
    "Release images must cover amd64 and arm64",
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
    `#!/bin/bash\n[[ "$*" == 'rev-parse HEAD' ]] || exit 99\nprintf '%s\\n' '${revision}'\n`,
  )
  writeFileSync(
    join(bin, "docker"),
    `#!/bin/bash\nprintf '%s\\0' "$@" '__END__' >> "$DOCKER_ARGS"\n`,
  )
  for (const name of ["git", "docker"]) chmodSync(join(bin, name), 0o755)
  let cases = 0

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
    const output = join(directory, "version-output")
    writeFileSync(output, "")
    const result = bash(
      version,
      { RELEASE_TAG: tag, RELEASE_PRERELEASE: prerelease, GITHUB_OUTPUT: output },
      bin,
    )
    assert.equal(result.status === 0, valid, `Release version ${tag}/${prerelease}`)
    const values = Object.fromEntries(
      readFileSync(output, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("=", 2)),
    )
    assert.deepEqual(
      values,
      valid ? { stable: String(prerelease === "false"), version: tag.slice(5), revision } : {},
      `Release version ${tag}/${prerelease}: outputs`,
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
