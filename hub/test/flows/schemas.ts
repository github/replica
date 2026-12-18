import { z } from "zod"

const revision = z.object({
  commit: z.string().regex(/^[0-9a-f]{40,64}$/),
  dirty: z.boolean(),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
})

export const flowRunSchema = z.object({
  version: z.literal(1),
  startedAt: z.string(),
  finishedAt: z.string().optional(),
  before: revision,
  after: revision.optional(),
  base: z
    .string()
    .regex(/^[0-9a-f]{40,64}$/)
    .optional(),
  head: z
    .string()
    .regex(/^[0-9a-f]{40,64}$/)
    .optional(),
  status: z.enum(["running", "passed", "failed"]),
  stable: z.boolean().optional(),
})

export const flowJourneySchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  title: z.string().min(1),
  status: z.enum(["running", "passed", "failed"]),
  setupFailure: z.enum(["target-startup", "browser-launch", "browser-setup"]).optional(),
  viewport: z.object({ width: z.literal(1280), height: z.literal(720) }),
  theme: z.literal("light"),
  screenshots: z.array(z.object({ file: z.string(), label: z.string() })),
  video: z.string().optional(),
  duration: z.number().positive().optional(),
})
