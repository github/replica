import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

import type { EnsembleHumanActor } from "../human-actor-types"
import { approveEnsembleVersion } from "../approve-ensemble-version"
import { decideEnsembleProposal } from "../decide-ensemble-proposal"
import { EnsembleError } from "../errors"
import { mergeEnsembleVersion } from "../merge-ensemble-version"

const contentHash = `sha256:${"a".repeat(64)}`
const spoofedActors: unknown[] = [
  undefined,
  null,
  "user-1",
  { kind: "agent", userId: "user-1" },
  { kind: "seat", seat: "forge" },
  { kind: "human" },
  { kind: "human", userId: "" },
  { kind: "human", userId: 7 },
]

const operations = {
  decide: (database: { $transaction: () => Promise<never> }, actor: unknown) =>
    decideEnsembleProposal({
      database: database as never,
      actor: actor as EnsembleHumanActor,
      repositoryId: randomUUID(),
      sessionId: randomUUID(),
      artifactId: randomUUID(),
      decision: "ACCEPT",
      contentHash,
    }),
  merge: (database: { $transaction: () => Promise<never> }, actor: unknown) =>
    mergeEnsembleVersion({
      database: database as never,
      actor: actor as EnsembleHumanActor,
      repositoryId: randomUUID(),
      sessionId: randomUUID(),
    }),
  approve: (database: { $transaction: () => Promise<never> }, actor: unknown) =>
    approveEnsembleVersion({
      database: database as never,
      actor: actor as EnsembleHumanActor,
      repositoryId: randomUUID(),
      sessionId: randomUUID(),
      artifactId: randomUUID(),
      contentHash,
    }),
}

describe("Ensemble human-only operations", () => {
  it.each(Object.keys(operations) as (keyof typeof operations)[])(
    "refuses to %s for anything but a signed-in person, before touching the database",
    async (name) => {
      for (const actor of spoofedActors) {
        const database = { $transaction: vi.fn<() => Promise<never>>() }
        const attempt = operations[name](database, actor)
        await expect(attempt).rejects.toBeInstanceOf(EnsembleError)
        await expect(attempt).rejects.toMatchObject({ code: "human_required" })
        expect(database.$transaction).not.toHaveBeenCalled()
      }
    },
  )
})
