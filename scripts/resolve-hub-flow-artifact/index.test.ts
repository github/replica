import { describe, expect, it } from "vitest"

import { selectJourneyArtifactTargets } from "."

const headSha = "a".repeat(40)
const repository = "team/app"

function input() {
  return {
    workflowRun: {
      id: 123,
      run_attempt: 2,
      event: "pull_request",
      path: ".github/workflows/hub-ci.yml",
      head_sha: headSha,
      head_branch: "feature",
      head_repository: { full_name: repository },
      actor: { login: "contributor" },
    },
    repository,
    jobs: [
      {
        name: "Journey evidence",
        conclusion: "success",
        steps: [{ name: "Upload successful journey media", conclusion: "success" }],
      },
    ],
    artifacts: [
      {
        id: 456,
        name: `journey-media-${headSha}-2`,
        expired: false,
      },
    ],
    pullRequests: [
      {
        number: 12,
        state: "open",
        base: { repo: { full_name: repository } },
        head: { sha: headSha, repo: { full_name: repository } },
      },
    ],
  }
}

describe("selectJourneyArtifactTargets()", () => {
  it.each([
    ["a push event", (value: ReturnType<typeof input>) => (value.workflowRun.event = "push")],
    [
      "a different workflow",
      (value: ReturnType<typeof input>) => (value.workflowRun.path = ".github/workflows/other.yml"),
    ],
    [
      "a fork run",
      (value: ReturnType<typeof input>) =>
        (value.workflowRun.head_repository = { full_name: "fork/app" }),
    ],
    [
      "a Dependabot run",
      (value: ReturnType<typeof input>) => (value.workflowRun.actor.login = "dependabot[bot]"),
    ],
  ])("does not publish %s", (_description, mutate) => {
    const value = input()
    mutate(value)

    expect(selectJourneyArtifactTargets(value).shouldPublish).toBe(false)
  })

  it.each([
    ["a missing journey job", []],
    [
      "a failed journey job",
      [
        {
          name: "Journey evidence",
          conclusion: "failure",
          steps: [{ name: "Upload successful journey media", conclusion: "success" }],
        },
      ],
    ],
    [
      "a skipped media upload",
      [
        {
          name: "Journey evidence",
          conclusion: "success",
          steps: [{ name: "Upload successful journey media", conclusion: "skipped" }],
        },
      ],
    ],
  ])("does not publish after %s", (_description, jobs) => {
    const value = input()
    value.jobs = jobs

    expect(selectJourneyArtifactTargets(value).shouldPublish).toBe(false)
  })

  it("selects every open same-repository PR with the exact head, excluding unsafe associations", () => {
    const value = input()
    value.pullRequests = [
      ...[12, 13].map((number) => ({
        number,
        state: "open",
        base: { repo: { full_name: repository } },
        head: { sha: headSha, repo: { full_name: repository } },
      })),
      {
        number: 14,
        state: "closed",
        base: { repo: { full_name: repository } },
        head: { sha: headSha, repo: { full_name: repository } },
      },
      {
        number: 15,
        state: "open",
        base: { repo: { full_name: repository } },
        head: { sha: "b".repeat(40), repo: { full_name: repository } },
      },
      {
        number: 16,
        state: "open",
        base: { repo: { full_name: repository } },
        head: { sha: headSha, repo: { full_name: "fork/app" } },
      },
      {
        number: 17,
        state: "open",
        base: { repo: { full_name: "other/app" } },
        head: { sha: headSha, repo: { full_name: repository } },
      },
    ]

    expect(selectJourneyArtifactTargets(value)).toMatchObject({
      shouldPublish: true,
      headSha,
      runId: 123,
      runAttempt: 2,
      pullRequestNumbers: [12, 13],
      artifactId: 456,
    })
  })

  it("selects the newest unexpired artifact at or below the run's attempt, for the exact head only", () => {
    const value = input()
    value.artifacts = [
      { id: 1, name: `journey-media-${headSha}-1`, expired: false },
      { id: 2, name: `journey-media-${"b".repeat(40)}-2`, expired: false },
      { id: 3, name: `journey-media-${headSha}-2`, expired: false },
    ]

    expect(selectJourneyArtifactTargets(value).artifactId).toBe(3)
  })

  it("publishes the copied evidence's artifact after a rerun of only the failed jobs", () => {
    // The issue #744 case: attempt 2 reran only a failed job and GitHub copied
    // the passing Journey evidence job into it, so the run's only artifact
    // carries the earlier attempt number.
    const value = input()
    value.artifacts = [
      { id: 7, name: `journey-media-${headSha}-1`, expired: false },
    ]

    expect(selectJourneyArtifactTargets(value)).toMatchObject({
      shouldPublish: true,
      artifactId: 7,
    })
  })

  it("falls back to an older artifact when the newest one has expired", () => {
    const value = input()
    value.artifacts = [
      { id: 1, name: `journey-media-${headSha}-1`, expired: false },
      { id: 2, name: `journey-media-${headSha}-2`, expired: true },
    ]

    expect(selectJourneyArtifactTargets(value).artifactId).toBe(1)
  })

  it.each([
    [
      "an artifact from a later attempt",
      [{ id: 1, name: `journey-media-${headSha}-3`, expired: false }],
    ],
    [
      "a malformed attempt suffix",
      [{ id: 1, name: `journey-media-${headSha}-x`, expired: false }],
    ],
    [
      "a suffix with a numeric prefix",
      [
        { id: 1, name: `journey-media-${headSha}-2-extra`, expired: false },
        { id: 2, name: `journey-media-${headSha}-2.5`, expired: false },
        { id: 3, name: `journey-media-${headSha}-2e3`, expired: false },
      ],
    ],
  ])(
    "keeps a successful media upload eligible when its only artifact is %s",
    (_description, artifacts) => {
      const value = input()
      value.artifacts = artifacts

      expect(selectJourneyArtifactTargets(value)).toMatchObject({
        shouldPublish: true,
        pullRequestNumbers: [12],
      })
      expect(selectJourneyArtifactTargets(value)).not.toHaveProperty("artifactId")
    },
  )

  it.each([
    ["missing", []],
    ["expired", [{ id: 456, name: `journey-media-${headSha}-2`, expired: true }]],
  ])(
    "keeps a successful media upload eligible when its artifact is %s",
    (_description, artifacts) => {
      const value = input()
      value.artifacts = artifacts

      expect(selectJourneyArtifactTargets(value)).toMatchObject({
        shouldPublish: true,
        pullRequestNumbers: [12],
      })
      expect(selectJourneyArtifactTargets(value)).not.toHaveProperty("artifactId")
    },
  )
})
