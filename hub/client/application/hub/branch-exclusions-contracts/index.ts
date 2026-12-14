import { z } from "zod"

import { repositorySchema } from "@application/hub/contracts"

const githubUrl = z.url({ protocol: /^https$/, hostname: /^github\.com$/ })
const configuration = z
  .object({ hub: z.record(z.string(), z.unknown()).optional() })
  .catchall(z.unknown())

export const branchExclusionsResponseSchema = z.object({
  repository: repositorySchema,
  prefixes: z.array(z.string()),
  revision: z.string().min(1),
  configText: z.string().transform((text, context) => {
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      context.addIssue({ code: "custom", message: "Invalid repository configuration." })
      return z.NEVER
    }
    const parsed = configuration.safeParse(value)
    if (!parsed.success) {
      context.addIssue({ code: "custom", message: "Invalid repository configuration." })
      return z.NEVER
    }
    return parsed.data
  }),
  permissions: z.object({
    state: z.enum(["available", "missing", "unknown"]),
    detail: z.string(),
    settingsUrl: githubUrl.optional(),
  }),
  workflow: z.object({
    state: z.enum(["configured", "missing", "unknown"]),
    detail: z.string(),
  }),
})

export const branchExclusionsProposalSchema = z.object({
  state: z.enum(["created", "partial", "uncertain"]),
  message: z.string(),
  pullRequestUrl: githubUrl.optional(),
  branchUrl: githubUrl.optional(),
})
