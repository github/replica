import { Prisma } from "../../../generated/prisma/client.ts"

/** Replaces or removes an export link's password hash and advances its policy revision. */
export function updateShareLinkPassword(
  database: Prisma.TransactionClient,
  input: {
    prototypeId: string
    publicId: string
    now: Date
    passwordHash: Prisma.InputJsonValue | null
  },
) {
  return database.shareLink.updateManyAndReturn({
    where: {
      prototypeId: input.prototypeId,
      publicId: input.publicId,
      backend: "export",
      revokedAt: null,
      expiresAt: { gt: input.now },
      exportState: { in: ["pending", "active"] },
    },
    data: {
      passwordHash: input.passwordHash ?? Prisma.DbNull,
      policyRevision: { increment: 1 },
    },
    select: { id: true, exportState: true },
  })
}
