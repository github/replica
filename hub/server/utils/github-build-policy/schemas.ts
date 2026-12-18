import { z } from "zod"

export const branchPrefixesSchema = z
  .array(
    z
      .string()
      .min(1)
      .max(100)
      .regex(/^[^\s\p{Cc}]+$/u),
  )
  .max(50)
  .refine((prefixes) => new Set(prefixes).size === prefixes.length)

export const branchPolicySchema = z.object({
  version: z.literal(1),
  hub: z.record(z.string(), z.unknown()).optional(),
})
