import { describe, expect, it, vi } from "vitest"

import { resolveReviewTarget, selectReviewTarget } from "./index.ts"

const repository = "octo/app"
const fork = { full_name: "fork/app" }
const head = "a".repeat(40)
const baseSha = "b".repeat(40)
const mergeBase = "c".repeat(40)

const workflowRun = {
  event: "pull_request",
  path: ".github/workflows/ai-review-request.yml",
  head_sha: head,
  head_branch: "feature",
  head_repository: { full_name: repository },
  actor: { login: "alliscode" },
  triggering_actor: { login: "alliscode" },
}
const event = { workflow_run: workflowRun }

const pullRequest = {
  number: 12,
  state: "open",
  draft: false,
  user: { login: "alliscode" },
  head: { sha: head, repo: { full_name: repository } },
  base: { sha: baseSha, ref: "main", repo: { full_name: repository } },
}

const skipped = { shouldReview: false, reason: expect.any(String), headSha: head }

describe("selectReviewTarget", () => {
  it("reviews the one open pull request from a pilot author at the run's head", () => {
    expect(
      selectReviewTarget({ workflowRun, repository, pullRequests: [pullRequest] }),
    ).toMatchObject({ shouldReview: true, headSha: head, pullRequestNumber: 12 })
  })

  it.each([
    ["a run not triggered by a pull request", { event: "push" }],
    ["a run of a lookalike workflow", { path: ".github/workflows/copy-ai-review-request.yml" }],
    ["a run from a fork", { head_repository: fork }],
    ["a run from a deleted fork", { head_repository: null }],
    ["a Dependabot run", { actor: { login: "dependabot[bot]" } }],
    ["a run on a Dependabot branch", { head_branch: "dependabot/npm_and_yarn/vite-7.0.0" }],
    ["a run by Copilot's agent", { actor: { login: "Copilot" } }],
    ["a run repeated by Copilot's agent", { triggering_actor: { login: "Copilot-SWE-Agent" } }],
  ])("skips %s", (_, run) => {
    expect(
      selectReviewTarget({
        workflowRun: { ...workflowRun, ...run },
        repository,
        pullRequests: [pullRequest],
      }),
    ).toEqual(skipped)
  })

  const newerHead = { ...pullRequest.head, sha: "d".repeat(40) }

  it.each([
    ["a head with no pull request", []],
    ["a head shared by two pull requests", [pullRequest, { ...pullRequest, number: 13 }]],
    ["a closed pull request", [{ ...pullRequest, state: "closed" }]],
    ["a pull request with newer commits", [{ ...pullRequest, head: newerHead }]],
    ["a pull request from a fork", [{ ...pullRequest, head: { ...pullRequest.head, repo: fork } }]],
    ["a pull request into a fork", [{ ...pullRequest, base: { ...pullRequest.base, repo: fork } }]],
    ["a draft", [{ ...pullRequest, draft: true }]],
    ["a pull request opened by Copilot's agent", [{ ...pullRequest, user: { login: "Copilot" } }]],
    ["an author outside the pilot", [{ ...pullRequest, user: { login: "someone-else" } }]],
    ["a pull request without an author", [{ ...pullRequest, user: null }]],
  ])("skips %s", (_, pullRequests) => {
    expect(selectReviewTarget({ workflowRun, repository, pullRequests })).toEqual(skipped)
  })
})

describe("resolveReviewTarget", () => {
  const apiUrl = "https://ghe.example.com/api/v3"
  const pulls = `${apiUrl}/repos/octo/app/commits/${head}/pulls?per_page=100`

  // Answers only the requests listed, recording every request made.
  function stubGitHub(responses: Record<string, Response>) {
    const fetch = vi.fn(async (url: URL) => {
      const response = responses[url.href]
      if (!response) throw new Error(`Unexpected request to ${url.href}.`)
      return response
    })
    vi.stubGlobal("fetch", fetch)
    return fetch
  }

  const page = (body: unknown, next?: string) =>
    Response.json(body, { headers: next ? { link: `<${next}>; rel="next"` } : {} })

  it("finds the pull request across pages and starts the change at its merge base", async () => {
    const secondPage = `${pulls}&page=2`
    stubGitHub({
      [pulls]: page([{ ...pullRequest, number: 11, state: "closed" }], secondPage),
      [secondPage]: page([pullRequest]),
      [`${apiUrl}/repos/octo/app/compare/${baseSha}...${head}?per_page=1`]: page({
        merge_base_commit: { sha: mergeBase },
      }),
    })

    expect(await resolveReviewTarget(event, repository, apiUrl, "token")).toEqual({
      shouldReview: true,
      reason: expect.any(String),
      headSha: head,
      pullRequestNumber: 12,
      baseSha: mergeBase,
      baseRef: "main",
    })
  })

  it("refuses a base branch whose name would write other step outputs", async () => {
    stubGitHub({
      [pulls]: page([
        { ...pullRequest, base: { ...pullRequest.base, ref: "main\nshould_review=true" } },
      ]),
      [`${apiUrl}/repos/octo/app/compare/${baseSha}...${head}?per_page=1`]: page({
        merge_base_commit: { sha: mergeBase },
      }),
    })

    await expect(resolveReviewTarget(event, repository, apiUrl, "token")).rejects.toThrow(
      /base branch/,
    )
  })

  it("doesn't follow pagination away from the API", async () => {
    const fetch = stubGitHub({
      [pulls]: page([], `https://elsewhere.example.com/repos/octo/app/commits/${head}/pulls`),
    })

    await expect(resolveReviewTarget(event, repository, apiUrl, "token")).rejects.toThrow()
    expect(fetch.mock.calls.map(([url]) => url.href)).toEqual([pulls])
  })
})
