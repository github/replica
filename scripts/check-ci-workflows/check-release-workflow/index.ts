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
import { delimiter, join } from "node:path"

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

function bash(script: string, env: Record<string, string>, bin: string) {
  return spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", script], {
    encoding: "utf8",
    env: { ...env, PATH: [bin, process.env.PATH].join(delimiter) },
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
      `type=semver,pattern={{major}}.{{minor}},${value},${when("stable")}`,
      `type=semver,pattern={{major}},${value},${when("stable")}`,
      `type=raw,value=latest,${when("stable")}`,
    ],
    "Only stable releases may add the shared image tags",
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
  assert.equal(
    upload["retention-days"],
    7,
    "Keep digests for a week so failed publication can be rerun",
  )
  assert(String(upload.path).includes("runner.temp") && String(upload.path).endsWith("/digests/*"))
  const exportStep = namedStep(build, "Export image digest")
  assert.equal(expression(exportStep.env?.IMAGE_DIGEST), "steps.build.outputs.digest")
  const download = actionStep(publish, "actions/download-artifact").with ?? {}
  assert.equal(download.pattern, "image-digest-*")
  assert(
    String(download.path).includes("runner.temp") && String(download.path).endsWith("/digests"),
  )
  assert.notEqual(download["merge-multiple"], true, "Keep architecture artifacts separate")
  assert.deepEqual(
    publish.concurrency,
    { group: "hub-release-publish", "cancel-in-progress": false },
    "Publish releases one at a time so each tag check sees earlier publications",
  )
  const publishStep = namedStep(publish, "Publish multiarchitecture image")
  assert.equal(expression(publishStep.env?.IMAGE_TAGS), "needs.prepare.outputs.tags")
  assert.equal(expression(publishStep.env?.RELEASE_VERSION), "needs.prepare.outputs.version")
  assert.equal(
    publishStep.env?.REPOSITORY_URL,
    "${{ github.server_url }}/${{ github.repository }}.git",
    "Publication must recheck this repository's release tags",
  )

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
  'ls-remote --tags --refs '"$REPOSITORY_URL"' refs/tags/hub-v*') printf '%s' "$RELEASED_TAGS" ;;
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

  for (const [tag, prerelease, valid] of [
    ["hub-v2.1.3", "false", true],
    ["hub-v10.0.0", "false", true],
    ["hub-v2.0.0-rc.1", "true", true],
    ["hub-v2.0.0-0.alpha-1", "true", true],
    ["hub-v1.2.3", "false", false],
    ["hub-v0.0.0", "false", false],
    ["hub-v1.3.0-rc.1", "true", false],
    ["hub-v2.1.3", "true", false],
    ["hub-v2.0.0-rc.1", "false", false],
    ["hub-v02.1.3", "false", false],
    ["hub-v2.1.3-rc.01", "true", false],
    ["hub-v2.1.3+build", "false", false],
    ["v2.1.3", "false", false],
    ["hub-v2.1", "false", false],
    ["hub-v2.1.3-", "true", false],
    ["hub-v2.1.3", "invalid", false],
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

  const runPublish = (
    imageTags: string | undefined,
    {
      version = "2.1.3",
      released = "",
      overrides = {} as Partial<Record<string, readonly string[]>>,
    } = {},
  ) => {
    const runner = join(directory, "runner")
    rmSync(runner, { recursive: true, force: true })
    for (const [architecture, digest] of Object.entries(digests)) {
      const path = join(runner, "digests", `image-digest-${architecture}`)
      const files = overrides[architecture] ?? [digest]
      if (!files.length) continue
      mkdirSync(path, { recursive: true })
      for (const file of files) writeFileSync(join(path, file), "")
    }
    const argsFile = join(directory, "docker-args")
    rmSync(argsFile, { force: true })
    const env: Record<string, string> = {
      RUNNER_TEMP: runner,
      DOCKER_ARGS: argsFile,
      RELEASE_VERSION: version,
      REPOSITORY_URL: "https://github.com/github/replica.git",
      RELEASED_TAGS: released,
    }
    if (imageTags !== undefined) env.IMAGE_TAGS = imageTags
    const result = bash(publish, env, bin)
    const args = existsSync(argsFile) ? readFileSync(argsFile, "utf8").split("\0").slice(0, -1) : []
    const tags: string[] = []
    const refs: string[] = []
    if (args.length) {
      assert.deepEqual(args.slice(0, 3), ["buildx", "imagetools", "create"])
      assert.equal(args.filter((arg) => arg === "__END__").length, 1)
      const remaining = args.slice(3, -1)
      while (remaining.length) {
        const arg = remaining.shift()!
        if (arg === "--tag") tags.push(remaining.shift()!)
        else refs.push(arg)
      }
    }
    return { status: result.status, invoked: args.length > 0, tags, refs }
  }

  const imageTags = (...names: string[]) => names.map((name) => `${image}:${name}`)
  const stable = imageTags("2.1.3", "2.1", "2", "latest").join("\n")
  for (const [name, tags, options, valid] of [
    ["stable release", stable, {}, true],
    ["prerelease", `${image}:2.0.0-rc.1`, { version: "2.0.0-rc.1" }, true],
    ["missing arm64", stable, { overrides: { arm64: [] } }, false],
    ["missing amd64", stable, { overrides: { amd64: [] } }, false],
    ["multiple digests", stable, { overrides: { arm64: ["b".repeat(64), "c".repeat(64)] } }, false],
    ["invalid digest", stable, { overrides: { arm64: ["not-a-digest"] } }, false],
    ["short digest", stable, { overrides: { amd64: ["a".repeat(63)] } }, false],
    ["missing tags", undefined, {}, false],
    ["empty tags", "", {}, false],
    ["leading blank tag", `\n${stable}`, {}, false],
    ["interior blank tag", [...imageTags("2.1.3"), "", ...imageTags("2.1")].join("\n"), {}, false],
    ["trailing blank tag", `${stable}\n`, {}, false],
    ["unexpected tag", `${stable}\n${image}:edge`, {}, false],
  ] as const) {
    const result = runPublish(tags, options)
    assert.equal(result.status === 0, valid, `Manifest publication with ${name}`)
    if (!valid) {
      assert(!result.invoked, "Invalid tags or digests must fail before invoking Docker")
    } else {
      assert.deepEqual(result.tags.sort(), tags!.split("\n").sort(), "Apply all prepared tags")
      assert.deepEqual(
        result.refs.sort(),
        Object.values(digests).map((digest) => `${image}@sha256:${digest}`),
        "Combine exactly both architecture digests",
      )
    }
    cases++
  }

  const tagRefs = (...versions: string[]) =>
    versions.map((name) => `${"f".repeat(40)}\trefs/tags/hub-v${name}\n`).join("")
  for (const [name, version, released, expected] of [
    [
      "first TypeScript release",
      "2.0.0",
      tagRefs("1.0.0", "1.0.1", "2.0.0"),
      ["2.0.0", "2.0", "2", "latest"],
    ],
    ["numeric ordering", "2.0.10", tagRefs("2.0.9", "2.0.10"), ["2.0.10", "2.0", "2", "latest"]],
    ["newer prerelease", "2.0.0", tagRefs("2.0.0", "2.1.0-rc.1"), ["2.0.0", "2.0", "2", "latest"]],
    ["unpublishable tag", "2.0.0", tagRefs("2.0.0", "03.0.0"), ["2.0.0", "2.0", "2", "latest"]],
    ["rerun after a patch", "2.0.0", tagRefs("2.0.0", "2.0.1"), ["2.0.0"]],
    ["older minor patch", "2.0.2", tagRefs("2.0.1", "2.1.0"), ["2.0.2", "2.0"]],
    ["older major patch", "2.4.1", tagRefs("2.4.0", "3.0.0"), ["2.4.1", "2.4", "2"]],
  ] as const) {
    const [major, minor] = version.split(".")
    const prepared = imageTags(version, `${major}.${minor}`, major, "latest").join("\n")
    const result = runPublish(prepared, { version, released })
    assert.equal(result.status, 0, `Shared tags for ${name}`)
    assert.deepEqual(result.tags.sort(), imageTags(...expected).sort(), `Shared tags for ${name}`)
    cases++
  }
  return cases
}
