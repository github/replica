import { randomUUID } from "node:crypto"

import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"
import { createEnsembleSession } from "../../../repositories/ensemble-sessions/create-ensemble-session/index.ts"
import { auditEnsembleDocument } from "../audit-ensemble-document/index.ts"
import { ensembleSeatContracts } from "../constants.ts"
import { hashEnsembleContent } from "../hash-ensemble-content/index.ts"
import type { EnsembleSeatAdapter, EnsembleSeatTask } from "../seat-adapter-types.ts"
import type { EnsembleViolation } from "../types.ts"
import { validateSeatProposal } from "../validate-seat-proposal/index.ts"

type ArtifactRow = Omit<Prisma.EnsembleArtifactCreateManyInput, "sessionId">
type EventRow = Omit<Prisma.EnsembleEventCreateManyInput, "sessionId">

/**
 * Runs the first Ensemble round for a new brief: Product frames acceptance criteria, Forge builds
 * a baseline, then Loom and Echo propose changes to that same baseline concurrently.
 *
 * Every proposal is validated against its seat's policy before admission. A rejected proposal gets
 * at most one corrective attempt; both attempts are kept so people can see what was refused and why.
 * Seat calls happen before the transaction, and the round is saved atomically afterwards.
 */
export async function startEnsembleSession(input: {
  database: Pick<PrismaClient, "$transaction">
  seats: EnsembleSeatAdapter
  repositoryId: string
  actorId: string
  title: string
  brief: string
  guidance: string[]
  now?: () => Date
}) {
  const now = input.now ?? (() => new Date())
  const sessionId = randomUUID()
  const artifacts: ArtifactRow[] = []
  const events: EventRow[] = []
  let sequence = 0
  function record(event: Omit<EventRow, "sequence" | "createdAt">) {
    sequence += 1
    events.push({ ...event, sequence, createdAt: now() })
  }

  record({
    type: "session.created",
    actorId: input.actorId,
    detail: { title: input.title, briefDigest: hashEnsembleContent(input.brief) },
  })

  const task: EnsembleSeatTask = {
    title: input.title,
    brief: input.brief,
    acceptanceCriteria: [],
    guidance: input.guidance,
  }

  try {
    const framing = await input.seats.frameBrief(task)
    task.acceptanceCriteria = framing.acceptanceCriteria
      .map((criterion) => criterion.trim())
      .filter(Boolean)
      .slice(0, 12)
    record({
      type: "brief.framed",
      seat: "PRODUCT",
      detail: { acceptanceCriteria: task.acceptanceCriteria, rationale: framing.rationale },
    })
  } catch (error) {
    record({ type: "seat.failed", seat: "PRODUCT", detail: { message: describe(error) } })
  }

  const baseline = await createBaseline(input.seats, task, record)
  if (!baseline) {
    return save("FAILED")
  }
  const baselineId = randomUUID()
  artifacts.push({
    id: baselineId,
    parentIds: [],
    kind: "BASELINE",
    seat: "FORGE",
    origin: input.seats.origin,
    status: "ADMITTED",
    attempt: baseline.attempt,
    edits: [],
    html: baseline.html,
    contentHash: hashEnsembleContent(baseline.html),
    changeKinds: [],
    violations: [],
    rationale: baseline.rationale,
    createdAt: now(),
  })
  record({
    type: "artifact.admitted",
    seat: "FORGE",
    artifactId: baselineId,
    detail: { kind: "BASELINE" },
  })

  const proposals = await Promise.allSettled(
    (["loom", "echo"] as const).map((seat) =>
      proposeWithCorrection(input.seats, task, seat, baseline.html),
    ),
  )
  for (const [index, outcome] of proposals.entries()) {
    const seat = index === 0 ? "LOOM" : "ECHO"
    if (outcome.status === "rejected") {
      record({ type: "seat.failed", seat, detail: { message: describe(outcome.reason) } })
      continue
    }
    for (const attempt of outcome.value.attempts) {
      const id = randomUUID()
      const html = attempt.validation.admitted ? attempt.validation.html : baseline.html
      artifacts.push({
        id,
        parentIds: [baselineId],
        kind: "PROPOSAL",
        seat,
        origin: input.seats.origin,
        status: attempt.validation.admitted ? "ADMITTED" : "REJECTED",
        attempt: attempt.attempt,
        edits: attempt.edits as unknown as Prisma.InputJsonValue,
        html,
        contentHash: hashEnsembleContent(
          attempt.validation.admitted ? html : JSON.stringify(attempt.edits),
        ),
        changeKinds: attempt.validation.changeKinds,
        violations: attempt.validation.admitted
          ? []
          : (attempt.validation.violations as unknown as Prisma.InputJsonValue),
        rationale: attempt.rationale,
        createdAt: now(),
      })
      record({
        type: attempt.validation.admitted ? "artifact.admitted" : "policy.rejected",
        seat,
        artifactId: id,
        detail: {
          attempt: attempt.attempt,
          changeKinds: attempt.validation.changeKinds,
          violations: attempt.validation.admitted
            ? []
            : attempt.validation.violations.map((v) => v.code),
        },
      })
    }
    if (outcome.value.failure !== undefined) {
      record({ type: "seat.failed", seat, detail: { message: outcome.value.failure } })
    }
  }
  record({ type: "round.completed", detail: {} })
  return save("REVIEWING")

  async function save(state: "REVIEWING" | "FAILED") {
    await input.database.$transaction((transaction) =>
      createEnsembleSession(transaction, {
        id: sessionId,
        repositoryId: input.repositoryId,
        createdById: input.actorId,
        title: input.title,
        brief: input.brief,
        briefDigest: hashEnsembleContent(input.brief),
        acceptanceCriteria: task.acceptanceCriteria,
        state,
        artifacts,
        events,
      }),
    )
    return { id: sessionId, state }
  }
}

async function createBaseline(
  seats: EnsembleSeatAdapter,
  task: EnsembleSeatTask,
  record: (event: Omit<EventRow, "sequence" | "createdAt">) => void,
) {
  const budget = ensembleSeatContracts.forge.correctionBudget
  for (let attempt = 1; attempt <= budget + 1; attempt += 1) {
    try {
      const result = await seats.createBaseline(task)
      const audit = auditEnsembleDocument(result.html)
      if (audit.ok) return { ...result, attempt }
      record({
        type: "policy.rejected",
        seat: "FORGE",
        detail: { attempt, kind: "BASELINE", violations: audit.violations.map((v) => v.code) },
      })
    } catch (error) {
      record({ type: "seat.failed", seat: "FORGE", detail: { attempt, message: describe(error) } })
      return null
    }
  }
  return null
}

async function proposeWithCorrection(
  seats: EnsembleSeatAdapter,
  task: EnsembleSeatTask,
  seat: "loom" | "echo",
  baselineHtml: string,
) {
  const attempts = []
  let correction: { violations: EnsembleViolation[] } | undefined
  const budget = ensembleSeatContracts[seat].correctionBudget
  for (let attempt = 1; attempt <= budget + 1; attempt += 1) {
    try {
      const proposal = await seats.proposeChange({ ...task, seat, baselineHtml, correction })
      const validation = validateSeatProposal({ seat, baselineHtml, edits: proposal.edits })
      attempts.push({ attempt, edits: proposal.edits, rationale: proposal.rationale, validation })
      if (validation.admitted) break
      correction = { violations: validation.violations }
    } catch (error) {
      return { attempts, failure: describe(error) }
    }
  }
  return { attempts, failure: undefined }
}

function describe(error: unknown) {
  return error instanceof Error ? error.message.slice(0, 500) : "The seat did not respond."
}
