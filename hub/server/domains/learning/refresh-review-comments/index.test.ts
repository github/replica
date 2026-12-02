import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { describe, expect, it, onTestFinished, vi } from "vitest"

import { LearningCommandError } from "../../../integrations/learning/run-learning-command/errors.ts"
import { refreshReviewComments } from "./index.ts"

function listedGrant(
  id: string,
  changes: {
    sources?: string[]
    grantedBy?: string
    activePurposes?: string[]
    expired?: boolean
  } = {},
) {
  return {
    grant: {
      id,
      sources: changes.sources ?? ["hub_review_comments"],
      grantedBy: { kind: changes.grantedBy ?? "human", id: "mona" },
    },
    activePurposes: changes.activePurposes ?? ["review"],
    expired: changes.expired ?? false,
  }
}

describe("refreshReviewComments()", () => {
  it("imports comments with only the review comment grant a person gave this repository", async () => {
    const temporaryDirectory = await mkdtemp(join(tmpdir(), "replica-refresh-review-"))
    onTestFinished(() => rm(temporaryDirectory, { recursive: true, force: true }))
    const runCommand = vi.fn((arguments_: string[]) =>
      Promise.resolve(
        arguments_[0] === "grants"
          ? [listedGrant("this-repository"), listedGrant("another-repository")]
          : { complete: true },
      ),
    )

    const refreshed = await refreshReviewComments({
      capture: () => Promise.resolve({ collection: { threads: [] } }),
      consent: () =>
        Promise.resolve({
          turnedOff: false,
          hubAdministrator: null,
          repositoryGrantId: "this-repository",
        }),
      runCommand,
      signal: new AbortController().signal,
      store: ["--store", "hub"],
      temporaryDirectory,
    })

    expect(refreshed).toEqual({ refreshed: true })
    expect(runCommand).toHaveBeenLastCalledWith(
      [
        "import",
        "hub-comments",
        resolve(temporaryDirectory, "review-collection.json"),
        "--grant",
        "this-repository",
        "--actor",
        "system:replica-hub",
        "--redact-deleted",
        "--store",
        "hub",
      ],
      expect.anything(),
    )
  })

  it("lets a Hub administrator's consent use only unexpired review comment grants people gave", async () => {
    const temporaryDirectory = await mkdtemp(join(tmpdir(), "replica-refresh-review-"))
    onTestFinished(() => rm(temporaryDirectory, { recursive: true, force: true }))
    const runCommand = vi.fn((arguments_: string[]) =>
      Promise.resolve(
        arguments_[0] === "grants"
          ? [
              listedGrant("usable"),
              listedGrant("with-another-source", {
                sources: ["hub_review_comments", "agent_session"],
              }),
              listedGrant("for-another-source", { sources: ["agent_session"] }),
              listedGrant("given-by-a-system", { grantedBy: "system" }),
              listedGrant("expired", { expired: true }),
              listedGrant("review-turned-off", { activePurposes: ["evaluation"] }),
            ]
          : { complete: true },
      ),
    )

    await refreshReviewComments({
      capture: () => Promise.resolve({ collection: { threads: [] } }),
      consent: () =>
        Promise.resolve({
          turnedOff: false,
          hubAdministrator: "human:admin",
          repositoryGrantId: null,
        }),
      runCommand,
      signal: new AbortController().signal,
      store: [],
      temporaryDirectory,
    })

    expect(runCommand).toHaveBeenLastCalledWith(
      [
        "import",
        "hub-comments",
        resolve(temporaryDirectory, "review-collection.json"),
        "--grant",
        "usable",
        "--actor",
        "system:replica-hub",
        "--redact-deleted",
      ],
      expect.anything(),
    )
  })

  it("says why the copy failed so a later pass can retry, but stops when cancelled", async () => {
    const runCommand = vi
      .fn()
      .mockRejectedValueOnce(new LearningCommandError("unavailable", "The store is busy."))
      .mockResolvedValueOnce([listedGrant("this-repository")])
      .mockRejectedValueOnce(new LearningCommandError("cancelled", "The worker stopped."))
    const dependencies = {
      capture: vi
        .fn()
        .mockRejectedValueOnce(new TypeError("Hub could not read the review comments.")),
      consent: () =>
        Promise.resolve({
          turnedOff: false,
          hubAdministrator: null,
          repositoryGrantId: "this-repository",
        }),
      runCommand,
      signal: new AbortController().signal,
      store: [],
      temporaryDirectory: "unused",
    }

    await expect(refreshReviewComments(dependencies)).resolves.toEqual({
      refreshed: false,
      reason: "unavailable",
    })
    await expect(refreshReviewComments(dependencies)).resolves.toEqual({
      refreshed: false,
      reason: "TypeError",
    })
    await expect(refreshReviewComments(dependencies)).rejects.toMatchObject({ code: "cancelled" })
  })
})
