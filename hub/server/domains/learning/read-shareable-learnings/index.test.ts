import { expect, it, vi } from "vitest"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command"
import { findLearningStore } from "../find-learning-store"
import { readShareableLearnings } from "."

vi.mock("../find-learning-store", () => ({ findLearningStore: vi.fn() }))
vi.mock("../../../integrations/learning/run-learning-command", () => ({
  runLearningCommand: vi.fn(),
}))

it("returns only accepted wording whose evidence permits publication and instruction", async () => {
  vi.mocked(findLearningStore).mockResolvedValue("/private/learning")
  const digest = `sha256:${"a".repeat(64)}`
  vi.mocked(runLearningCommand).mockImplementation((args) => {
    const publication = args[args.indexOf("--purpose") + 1] === "publication"
    return Promise.resolve(
      ["review-only", "publish-only", "eligible"].map((id) => ({
        withheld: publication && id === "review-only",
        reviewBefore: null,
        status: { recallEligible: id !== "publish-only", problems: [] },
        record: { id, digest, state: "accepted", content: id, evidence: ["Private source"] },
      })),
    )
  })

  const result = await readShareableLearnings({
    cliPath: "/cli",
    nodePath: "/node",
    root: "/private",
    repositoryId: "repo",
    repositoryScope: "github.com/repositories/123",
    learningIds: ["review-only", "publish-only", "eligible"],
    staticDirectories: [],
  })

  expect(result).toEqual([
    { id: "eligible", digest, title: null, content: "eligible", reviewBefore: null },
  ])
})
