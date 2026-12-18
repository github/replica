import { z } from "zod"

import { branchPrefixesSchema } from "../../utils/read-build-branch-policy/index.ts"

export const branchExclusionsInputSchema = z.strictObject({
  prefixes: branchPrefixesSchema.refine((prefixes) =>
    prefixes.every(
      (prefix) =>
        !/^[/-]|\/\/|\.\.|@\{|(?:^|\/)\.|\.lock(?:\/|$)/u.test(`${prefix}replica-prefix-check`) &&
        !["~", "^", ":", "?", "*", "[", "\\"].some((character) => prefix.includes(character)),
    ),
  ),
  revision: z.string().regex(/^[0-9a-f]{64}$/),
})

export const configurationSchema = z.object({
  version: z.literal(1),
  hub: z.record(z.string(), z.unknown()).optional(),
  builds: z.record(z.string(), z.unknown()).optional(),
})
