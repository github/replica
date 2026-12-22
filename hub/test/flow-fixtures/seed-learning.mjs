import { execFileSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"

import {
  openProvider,
  prepareLocalLearningStore,
  resolveEnvironment,
} from "../../../packages/learning/src/config.mjs"
import { createLearningStore } from "../../../packages/learning/src/store.mjs"

export async function seedLearning(checkout, content) {
  await mkdir(checkout)
  execFileSync("git", ["init", "--quiet"], { cwd: checkout })
  await writeFile(`${checkout}/.gitignore`, ".replica/\n")
  await prepareLocalLearningStore(checkout)
  const environment = await resolveEnvironment({ cwd: checkout, env: {} })
  const { scope } = environment
  if (!scope) throw new Error("The fixture checkout has no local learning identity.")
  const { provider } = await openProvider(environment)
  const store = await createLearningStore({ provider })
  try {
    const human = { scope, principal: { kind: "human", id: "local:reviewer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const grant = await store.addGrant(human, {
      purposes: ["review", "instruction"],
      sources: ["agent_session"],
      basis: "Use feedback from this prototype session.",
    })
    const { episodeId } = await store.importAgentSession(
      agent,
      {
        sessionId: "release-planning",
        messages: [{ role: "user", text: "The release checklist needs an owner on each task." }],
      },
      { grantIds: [grant.id] },
    )
    const events = await provider.readRecords("events", { scope })
    await store.proposeMemory(agent, {
      schemaVersion: "replica.memory-proposal/v1",
      kind: "rule",
      content,
      evidence: [{ episodeId, eventIds: events.map(({ id }) => id) }],
      rationale: {
        recurrence: "Reviewers need to know who will complete each release task.",
        expectedBenefit: "Release managers can follow up with the right person.",
        falsification: "Reviewers still cannot find the task owner.",
      },
      lifecycle: { action: "new" },
      consolidator: { id: "manual", version: "1" },
    })
  } finally {
    await store.close()
  }
}
