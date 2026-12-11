import { z } from "zod"

const seatSchema = z.enum(["product", "forge", "loom", "echo"])
const changeKindSchema = z.enum(["structure", "presentation", "content", "behavior"])
const personSchema = z.object({
  id: z.string(),
  login: z.string().nullable(),
  name: z.string().nullable(),
})

export const ensembleSeatContractSchema = z.object({
  id: seatSchema,
  version: z.string(),
  name: z.string(),
  role: z.string(),
  responsibility: z.string(),
  capabilities: z.array(z.string()),
  mutationScope: z.array(changeKindSchema),
  approvalPolicy: z.literal("human"),
  correctionBudget: z.number(),
})

export const ensembleSessionsResponseSchema = z.object({
  seatOrigin: z.enum(["scripted", "remote"]),
  seats: z.array(ensembleSeatContractSchema),
  sessions: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      state: z.enum(["reviewing", "approved", "failed"]),
      createdAt: z.string(),
      createdBy: z.string().nullable(),
    }),
  ),
})

export const ensembleArtifactSchema = z.object({
  id: z.string(),
  parentIds: z.array(z.string()),
  kind: z.enum(["baseline", "proposal", "version"]),
  seat: seatSchema.nullable(),
  origin: z.enum(["scripted", "remote", "human", "merge"]),
  status: z.enum(["admitted", "rejected", "accepted", "declined", "approved"]),
  attempt: z.number(),
  edits: z.array(z.object({ find: z.string(), replace: z.string() })),
  html: z.string(),
  contentHash: z.string(),
  changeKinds: z.array(changeKindSchema),
  violations: z.array(
    z.object({ code: z.string(), message: z.string(), changeKind: changeKindSchema.optional() }),
  ),
  rationale: z.string(),
  basisDigest: z.string().nullable(),
  createdAt: z.string(),
})

export const ensembleSessionSchema = z.object({
  id: z.string(),
  title: z.string(),
  brief: z.string(),
  briefDigest: z.string(),
  acceptanceCriteria: z.array(z.string()),
  state: z.enum(["reviewing", "approved", "failed"]),
  revision: z.number(),
  createdAt: z.string(),
  createdBy: personSchema,
  artifacts: z.array(ensembleArtifactSchema),
  decisions: z.array(
    z.object({
      id: z.string(),
      artifactId: z.string(),
      decision: z.enum(["accept", "reject", "approve"]),
      contentHash: z.string(),
      note: z.string().nullable(),
      actor: personSchema,
      createdAt: z.string(),
    }),
  ),
  events: z.array(
    z.object({
      id: z.string(),
      sequence: z.number(),
      type: z.string(),
      seat: seatSchema.nullable(),
      artifactId: z.string().nullable(),
      detail: z.record(z.string(), z.unknown()),
      createdAt: z.string(),
    }),
  ),
})

export const ensembleCreatedSchema = z.object({
  id: z.string(),
  state: z.enum(["REVIEWING", "FAILED"]),
})

export const ensembleMutationSchema = z.object({}).loose()
