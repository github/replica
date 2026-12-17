import { z } from "zod"

export const maximumConfigurationBytes = 16_384
export const shaSchema = z.string().regex(/^[0-9a-f]{40}$/)
export const repositorySchema = z.object({
  id: z.number().int().positive(),
  full_name: z
    .string()
    .max(255)
    .regex(/^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/),
  default_branch: z.string().min(1).max(255),
})
export const referenceSchema = z.object({
  ref: z.string(),
  object: z.object({ type: z.literal("commit"), sha: shaSchema }),
})
export const treeSchema = z.object({
  truncated: z.literal(false),
  tree: z
    .array(z.object({ path: z.string(), mode: z.string(), type: z.string(), sha: shaSchema }))
    .max(2_000),
})
export const fileSchema = z.object({
  sha: shaSchema,
  encoding: z.literal("base64"),
  size: z.number().int().nonnegative().max(maximumConfigurationBytes),
  content: z.string().max(32_768),
})
export const tokenSchema = z.object({
  token: z.string().min(1).max(2_000),
  expires_at: z.iso.datetime({ offset: true }),
  permissions: z.object({
    contents: z.enum(["read", "write"]),
    pull_requests: z.enum(["read", "write"]).optional(),
  }),
})
export const installationSchema = z.object({
  id: z.number().int().positive(),
  app_id: z.number().int().positive(),
  suspended_at: z.string().nullable(),
  permissions: z.record(z.string(), z.string()),
  html_url: z.string().optional(),
})
