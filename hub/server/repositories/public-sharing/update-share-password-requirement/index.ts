import type { Prisma } from "../../../generated/prisma/client.ts"

/** Allows or disallows public links without a password, advancing the setting's revision. */
export function updateSharePasswordRequirement(
  database: Prisma.TransactionClient,
  input: { id: string; optional: boolean },
) {
  return database.sharingSetting.update({
    where: { id: input.id },
    data: { optionalSharePasswords: input.optional, revision: { increment: 1 } },
  })
}
