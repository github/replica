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

const branchPolicySchema = z.object({
  version: z.literal(1),
  hub: z.record(z.string(), z.unknown()).optional(),
})

export function readExcludedBuildBranches(configuration: unknown): string[] {
  const parsed = branchPolicySchema.safeParse(configuration)
  if (!parsed.success) {
    throw new Error(
      ".github/replica.json must be a version 1 object with an optional hub object.",
      {
        cause: parsed.error,
      },
    )
  }
  const { hub } = parsed.data
  const prefixes = branchPrefixesSchema.safeParse(
    hub && Object.hasOwn(hub, "excludedBranches") ? hub.excludedBranches : [],
  )
  if (!prefixes.success) {
    throw new Error(
      ".github/replica.json hub.excludedBranches must contain up to 50 distinct prefixes of 1–100 characters without spaces or control characters.",
      { cause: prefixes.error },
    )
  }
  return prefixes.data
}

export function isExcludedBuildBranch(branch: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => branch.startsWith(prefix))
}
