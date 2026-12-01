import type { Prisma } from "../../../generated/prisma/client.ts"

export function createShareLink(
  database: Prisma.TransactionClient,
  input: {
    buildId: string
    createdAt: Date
    createdByExternalIdentityId?: string
    createdById: string
    createdByLogin: string
    expiresAt: Date
    label: string
    prototypeId: string
    publicId: string
    exportLink?: { passwordHash: Prisma.InputJsonValue | null }
  },
) {
  const { exportLink, ...link } = input
  return database.shareLink.create({
    data: {
      ...link,
      ...(exportLink
        ? {
            backend: "export",
            exportState: "pending",
            ...(exportLink.passwordHash ? { passwordHash: exportLink.passwordHash } : {}),
          }
        : {}),
    },
  })
}
