import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { describe, expect, it } from "vitest"
import { parse } from "yaml"

import { checkReleaseWorkflow } from "."
import type { Step, Workflow } from "../types.ts"

const path = resolve(import.meta.dirname, "../../../.github/workflows/hub-release.yml")
const committed = () => parse(readFileSync(path, "utf8")) as Workflow
const step = (steps: Step[] | undefined, match: (step: Step) => boolean) => {
  const found = steps?.find(match)
  assert(found)
  return found
}

describe("checkReleaseWorkflow()", () => {
  it("accepts the committed workflow and runs its shell steps", () => {
    expect(checkReleaseWorkflow(committed())).toBeGreaterThan(30)
  })

  it.each([
    {
      name: "builds from the Hub directory instead of the repository root",
      error: /repository root context/,
      mutate(workflow: Workflow) {
        step(workflow.jobs.build.steps, (candidate) => candidate.id === "build").with!.context =
          "hub"
      },
    },
    {
      name: "accepts major versions with leading zeros",
      error: /Release version hub-v02\.1\.3/,
      mutate(workflow: Workflow) {
        const version = step(
          workflow.jobs.prepare.steps,
          (candidate) => candidate.name === "Read release version",
        )
        version.run = version.run!.replace("^hub-v(0|[1-9][0-9]*)", "^hub-v([0-9]+)")
      },
    },
    {
      name: "checks out the release tag by name",
      error: /release event's commit/,
      mutate(workflow: Workflow) {
        step(workflow.jobs.prepare.steps, (candidate) =>
          Boolean(candidate.uses?.startsWith("actions/checkout@")),
        ).with!.ref = "${{ github.event.release.tag_name }}"
      },
    },
    {
      name: "accepts versions reserved for the Rails Hub",
      error: /Release version hub-v1\.2\.3/,
      mutate(workflow: Workflow) {
        const version = step(
          workflow.jobs.prepare.steps,
          (candidate) => candidate.name === "Read release version",
        )
        version.run = version.run!.replace("< 2 ))", "< 0 ))")
      },
    },
    {
      name: "moves latest for prereleases",
      error: /Only stable releases/,
      mutate(workflow: Workflow) {
        const metadata = step(workflow.jobs.prepare.steps, (candidate) =>
          Boolean(candidate.uses?.startsWith("docker/metadata-action@")),
        )
        metadata.with!.tags = String(metadata.with!.tags).replace(
          "type=raw,value=latest,enable=${{ steps.release.outputs.stable == 'true' }}",
          "type=raw,value=latest",
        )
      },
    },
    {
      name: "moves latest without checking for newer releases",
      error: /Shared tags for rerun after a patch/,
      mutate(workflow: Workflow) {
        const publish = step(
          workflow.jobs.publish.steps,
          (candidate) => candidate.name === "Publish multiarchitecture image",
        )
        publish.run = publish.run!.replace("move=$move_latest", "move=true")
      },
    },
    {
      name: "builds arm64 on an amd64 runner",
      error: /native runners/,
      mutate(workflow: Workflow) {
        const [, arm64] = workflow.jobs.build.strategy!.matrix.include as Record<string, string>[]
        arm64.runner = "ubuntu-latest"
      },
    },
    {
      name: "publishes releases concurrently",
      error: /one at a time/,
      mutate(workflow: Workflow) {
        delete workflow.jobs.publish.concurrency
      },
    },
  ])("rejects a workflow that $name", ({ error, mutate }) => {
    const workflow = committed()
    mutate(workflow)
    expect(() => checkReleaseWorkflow(workflow)).toThrow(error)
  })
})
