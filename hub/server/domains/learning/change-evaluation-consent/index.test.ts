import { randomUUID } from "node:crypto"
import { mkdir, rm } from "node:fs/promises"
import { resolve } from "node:path"
import { expect, it, onTestFinished } from "vitest"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command"
import { learningStoreArguments } from "../learning-store-arguments"
import { prepareLearningStore } from "../prepare-learning-store"
import { changeEvaluationConsent } from "."

it("keeps the existing review and note grants when changing evaluation consent", async () => {
  const root = resolve(".local", `evaluation-consent-${randomUUID()}`)
  await mkdir(root, { mode: 0o700, recursive: true })
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const settings = {
    actor: "human:mona",
    root,
    repositoryId: randomUUID(),
    repositoryScope: "github.com/repositories/123",
    staticDirectories: [],
    cliPath: resolve("../packages/learning/bin/replica-learning.mjs"),
    nodePath: process.execPath,
  }
  const store = learningStoreArguments(
    await prepareLearningStore({ ...settings, repositoryKey: settings.repositoryId }),
  )
  function run(args: string[]) {
    return runLearningCommand([...args, ...store], settings)
  }
  for (const source of ["agent_session", "hub_review_comments"]) {
    await run([
      "grants",
      "add",
      "--purpose",
      "review",
      "--purpose",
      "instruction",
      "--source",
      source,
      "--basis",
      "Existing source consent.",
      "--by",
      settings.actor,
    ])
  }
  const original = await run(["grants", "list"])
  const input = { ...settings, source: "hub_review_comments" as const }
  const grantId = await changeEvaluationConsent({ ...input, grantId: null, allowed: true })
  await changeEvaluationConsent({ ...input, grantId, allowed: false })
  const remaining = (await run(["grants", "list"])) as Array<{ activePurposes: string[] }>
  expect(remaining.filter(({ activePurposes }) => activePurposes.length)).toEqual(original)
}, 30_000)
