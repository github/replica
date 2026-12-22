import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { describe, expect, it } from "vitest"
import { parse } from "yaml"

import { checkAiReviewWorkflows } from "."
import type { Step, Workflow } from "../types.ts"

const workflows = resolve(import.meta.dirname, "../../../.github/workflows")
const committed = (name: string) =>
  parse(readFileSync(resolve(workflows, `${name}.yml`), "utf8")) as Workflow
const step = (steps: Step[] | undefined, match: (step: Step) => boolean) => {
  const found = steps?.find(match)
  assert(found)
  return found
}

describe("checkAiReviewWorkflows()", () => {
  it("accepts the committed workflows", () => {
    expect(() =>
      checkAiReviewWorkflows(committed("ai-review-request"), committed("ai-review")),
    ).not.toThrow()
  })

  it.each([
    {
      name: "gives the pull request workflow a token",
      error: /request must have no permissions/,
      mutate(request: Workflow) {
        request.permissions = { contents: "read" }
      },
    },
    {
      name: "starts from a workflow other than the request",
      error: /start only from the AI review request/,
      mutate(_request: Workflow, review: Workflow) {
        review.on!.workflow_run!.workflows = ["Hub CI"]
      },
    },
    {
      name: "keeps reviewing an outdated commit",
      error: /replace the review of an older commit/,
      mutate(_request: Workflow, review: Workflow) {
        delete review.jobs.review.concurrency
      },
    },
    {
      name: "lets the review of an older commit finish",
      error: /replace the review of an older commit/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.review.concurrency!["cancel-in-progress"] = false
      },
    },
    {
      name: "groups reviews by commit rather than by pull request",
      error: /replace the review of an older commit/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.review.concurrency!.group = "ai-review-${{ needs.resolve.outputs.head_sha }}"
      },
    },
    {
      name: "cancels before finding the pull request",
      error: /only after finding the pull request's current head/,
      mutate(_request: Workflow, review: Workflow) {
        review.concurrency = {
          group: "ai-review-${{ github.event.workflow_run.head_branch }}",
          "cancel-in-progress": true,
        }
      },
    },
    {
      name: "cancels while finding the pull request",
      error: /only after finding the pull request's current head/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.resolve.concurrency = {
          group: "ai-review-${{ github.event.workflow_run.head_branch }}",
          "cancel-in-progress": true,
        }
      },
    },
    {
      name: "reviews pull requests from forks",
      error: /skip forks/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.resolve.if = "github.event.workflow_run.event == 'pull_request'"
      },
    },
    {
      name: "lets the Copilot job write to pull requests",
      error: /Only the review job may call Copilot/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.review.permissions!["pull-requests"] = "write"
      },
    },
    {
      name: "lets the writing job call Copilot",
      error: /Only the publish job may write/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.publish.permissions!["copilot-requests"] = "write"
      },
    },
    {
      name: "checks out the pull request head",
      error: /check out trusted code/,
      mutate(_request: Workflow, review: Workflow) {
        step(review.jobs.review.steps, (candidate) =>
          Boolean(candidate.uses?.startsWith("actions/checkout@")),
        ).with!.ref = "${{ github.event.workflow_run.head_sha }}"
      },
    },
    {
      name: "installs the pull request's dependencies",
      error: /only the reviewers may read the pull request's files/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.review.steps!.push({ run: 'npm ci --prefix "$RUNNER_TEMP/pull-request"' })
      },
    },
    {
      name: "installs ${RUNNER_TEMP}/pull-request",
      error: /only the reviewers may read the pull request's files/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.review.steps!.push({ run: 'npm ci --prefix "${RUNNER_TEMP}/pull-request"' })
      },
    },
    {
      name: "installs ${{runner.temp}}/pull-request",
      error: /only the reviewers may read the pull request's files/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.review.steps!.push({ run: 'npm ci --prefix "${{runner.temp}}/pull-request"' })
      },
    },
    {
      name: "names the pull request's folder in a step's environment",
      error: /only the reviewers may read the pull request's files/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.review.steps!.push({
          run: 'npm ci --prefix "$PULL_REQUEST"',
          env: { PULL_REQUEST: "${{ runner.temp }}/pull-request" },
        })
      },
    },
    {
      name: "passes the pull request's folder to an action",
      error: /only the reviewers may read the pull request's files/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.review.steps!.push({
          uses: "octo/scan@0123456789abcdef0123456789abcdef01234567",
          with: { path: "${{ runner.temp }}/pull-request" },
        })
      },
    },
    {
      name: "runs the reviewers from the pull request's folder",
      error: /only the reviewers may read the pull request's files/,
      mutate(_request: Workflow, review: Workflow) {
        const reviewers = step(review.jobs.review.steps, (candidate) => candidate.id === "review")
        reviewers["working-directory"] = "${{ runner.temp }}/pull-request"
      },
    },
    {
      name: "runs a step outside the trusted checkout",
      error: /run every step from the trusted checkout/,
      mutate(_request: Workflow, review: Workflow) {
        const publish = step(review.jobs.publish.steps, (candidate) =>
          Boolean(candidate.run?.includes("publish-review/index.ts")),
        )
        publish["working-directory"] = "${{ runner.temp }}/ai-review"
      },
    },
    {
      name: "names the pull request's folder after a quoted variable",
      error: /only the reviewers may read the pull request's files/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.review.steps!.push({ run: 'npm ci --prefix "$RUNNER_TEMP"/pull-request' })
      },
    },
    {
      name: "names the pull request's folder in a job's environment",
      error: /only the reviewers may read the pull request's files/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.review.env!.PULL_REQUEST = "${{ runner.temp }}/pull-request"
        review.jobs.review.steps!.push({ run: 'npm ci --prefix "$PULL_REQUEST"' })
      },
    },
    {
      name: "sets a job's working folder",
      error: /run every step from the trusted checkout/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.publish.defaults = {
          run: { "working-directory": "${{ runner.temp }}/ai-review" },
        }
      },
    },
    {
      name: "changes to a downloaded folder",
      error: /run every step from the trusted checkout/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.publish.steps!.push({ run: 'cd "$RUNNER_TEMP/ai-review" && bash publish.sh' })
      },
    },
    {
      name: "runs a downloaded file",
      error: /never run fetched or downloaded files/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.publish.steps!.push({ run: 'bash "$RUNNER_TEMP/ai-review/publish.sh"' })
      },
    },
    {
      name: "runs a file from ${{ runner.temp }}",
      error: /never run fetched or downloaded files/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.publish.steps!.push({ run: 'bash "${{ runner.temp }}/ai-review/publish.sh"' })
      },
    },
    {
      name: "runs a downloaded file after a quoted variable",
      error: /never run fetched or downloaded files/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.publish.steps!.push({ run: 'bash "$RUNNER_TEMP"/ai-review/publish.sh' })
      },
    },
    {
      name: "runs a downloaded file inside a condition",
      error: /never run fetched or downloaded files/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.publish.steps!.push({
          run: 'if [ -f "$RUNNER_TEMP/ai-review/publish.sh" ]; then bash "$RUNNER_TEMP/ai-review/publish.sh"; fi',
        })
      },
    },
    {
      name: "gives the token to the step that fetches the pull request",
      error: /pass a token only to the resolve, review and publish steps/,
      mutate(_request: Workflow, review: Workflow) {
        step(review.jobs.review.steps, (candidate) =>
          Boolean(candidate.run?.startsWith("git init")),
        ).env = { GH_TOKEN: "${{ github.token }}" }
      },
    },
    {
      name: "installs the PR Artifact extension without checking its digest",
      error: /verify its binary digest/,
      mutate(_request: Workflow, review: Workflow) {
        const install = step(review.jobs.publish.steps, (candidate) =>
          Boolean(candidate.run?.startsWith("gh extension install")),
        )
        install.run = "gh extension install github/gh-pr-artifact --pin v0.5.1"
      },
    },
    {
      name: "uses a movable action tag",
      error: /immutable commit SHAs/,
      mutate(_request: Workflow, review: Workflow) {
        step(review.jobs.review.steps, (candidate) =>
          Boolean(candidate.uses?.startsWith("actions/upload-artifact@")),
        ).uses = "actions/upload-artifact@v7"
      },
    },
    {
      name: "doesn't request a review when a pull request changes its base branch",
      error: /only for pull request updates/,
      mutate(request: Workflow) {
        request.on!.pull_request!.types = ["opened", "reopened", "synchronize", "ready_for_review"]
      },
    },
    {
      name: "requests a review when only a title or description changes",
      error: /only base branch changes may request a review/,
      mutate(request: Workflow) {
        delete request.jobs.request.if
      },
    },
    {
      name: "reviews after a skipped request",
      error: /skipped requests/,
      mutate(_request: Workflow, review: Workflow) {
        review.jobs.resolve.if = review.jobs.resolve.if!.replace(
          "github.event.workflow_run.conclusion == 'success' &&",
          "",
        )
      },
    },
    {
      name: "forgets the base branch it resolved",
      error: /pass on the base branch it resolved/,
      mutate(_request: Workflow, review: Workflow) {
        delete review.jobs.resolve.outputs!.base_ref
      },
    },
    {
      name: "publishes without the base branch it resolved",
      error: /publish only to the base branch it reviewed/,
      mutate(_request: Workflow, review: Workflow) {
        delete review.jobs.publish.env!.BASE_REF
      },
    },
    {
      name: "publishes without checking the base branch",
      error: /publish only for the reviewed pull request, head and base branch/,
      mutate(_request: Workflow, review: Workflow) {
        const publish = step(review.jobs.publish.steps, (candidate) =>
          Boolean(candidate.run?.includes("publish-review/index.ts")),
        )
        publish.run = publish.run!.replace(' "$BASE_REF"', "")
      },
    },
  ])("rejects a workflow that $name", ({ error, mutate }) => {
    const request = committed("ai-review-request")
    const review = committed("ai-review")
    mutate(request, review)
    expect(() => checkAiReviewWorkflows(request, review)).toThrow(error)
  })
})
