import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"

import { decideEnsembleProposal } from "../../../server/domains/ensemble/decide-ensemble-proposal"
import { startEnsembleSession } from "../../../server/domains/ensemble/start-ensemble-session"
import { createScriptedSeatAdapter } from "../../../server/integrations/ensemble-seats/create-scripted-seat-adapter"
import { prisma } from "../../../server/integrations/prisma"

async function createDecidedSession() {
  const user = await prisma.user.create({
    data: { profile: { create: { provider: "local", login: "mona", name: "Mona" } } },
  })
  const repository = await prisma.repository.create({
    data: { nameWithOwner: `team/ensemble-${randomUUID()}`, defaultBranch: "main" },
  })
  const { id: sessionId } = await startEnsembleSession({
    database: prisma,
    seats: createScriptedSeatAdapter(),
    repositoryId: repository.id,
    actorId: user.id,
    title: "Onboarding",
    brief: "Connect a first repository.",
    guidance: [],
  })
  const echo = await prisma.ensembleArtifact.findFirstOrThrow({
    where: { sessionId, seat: "ECHO" },
  })
  await decideEnsembleProposal({
    database: prisma,
    actor: { kind: "human", userId: user.id },
    repositoryId: repository.id,
    sessionId,
    artifactId: echo.id,
    decision: "ACCEPT",
    contentHash: echo.contentHash,
  })
  return { sessionId, artifactId: echo.id }
}

describe("Ensemble collaboration migration", () => {
  it("keeps decisions and events append-only", async () => {
    const { sessionId } = await createDecidedSession()

    for (const table of ["ensemble_decisions", "ensemble_events"]) {
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE ${table} SET created_at = created_at WHERE session_id = $1::uuid`,
          sessionId,
        ),
      ).rejects.toThrow("append-only")
      await expect(
        prisma.$executeRawUnsafe(`DELETE FROM ${table} WHERE session_id = $1::uuid`, sessionId),
      ).rejects.toThrow("append-only")
    }
    expect(await prisma.ensembleDecision.count({ where: { sessionId } })).toBe(1)
    expect(await prisma.ensembleEvent.count({ where: { sessionId } })).toBeGreaterThan(0)
  })

  it("fixes artifact content and lineage while allowing its review status to change", async () => {
    const { artifactId } = await createDecidedSession()
    const before = await prisma.ensembleArtifact.findUniqueOrThrow({ where: { id: artifactId } })

    for (const change of [
      { html: "<p>Rewritten</p>" },
      { contentHash: `sha256:${"0".repeat(64)}` },
      { edits: [] },
      { parentIds: [] },
    ]) {
      await expect(
        prisma.ensembleArtifact.update({ where: { id: artifactId }, data: change }),
      ).rejects.toThrow("immutable")
    }
    await expect(prisma.ensembleArtifact.delete({ where: { id: artifactId } })).rejects.toThrow(
      "cannot be deleted",
    )

    await prisma.ensembleArtifact.update({
      where: { id: artifactId },
      data: { status: "DECLINED" },
    })
    const after = await prisma.ensembleArtifact.findUniqueOrThrow({ where: { id: artifactId } })
    expect({ ...after, updatedAt: before.updatedAt }).toEqual({ ...before, status: "DECLINED" })
  })
})
