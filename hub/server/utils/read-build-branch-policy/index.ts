import { branchPolicySchema, branchPrefixesSchema } from "../github-build-policy/schemas.ts"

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
