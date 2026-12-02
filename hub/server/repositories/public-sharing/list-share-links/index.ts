import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"

export interface ShareLinkPage {
  /** The last link of the previous page, in newest-first order. */
  after?: { createdAt: Date; id: string }
  take: number
}

/**
 * Lists a prototype's share links newest first. With a page, it reads only active links (and
 * exports still revoking) after the cursor, so a page never loads the link history.
 */
export function listShareLinks(
  database: PrismaClient | Prisma.TransactionClient,
  prototypeId: string,
  hosted = false,
  page?: ShareLinkPage,
) {
  const now = new Date()
  return database.shareLink.findMany({
    where: {
      prototypeId,
      ...(page
        ? {
            AND: [
              {
                OR: [
                  { expiresAt: { gt: now }, revokedAt: null },
                  { backend: "export", exportState: "revoking", filesDeletedAt: null },
                ],
              },
              ...(page.after
                ? [
                    {
                      OR: [
                        { createdAt: { lt: page.after.createdAt } },
                        { createdAt: page.after.createdAt, id: { lt: page.after.id } },
                      ],
                    },
                  ]
                : []),
            ],
          }
        : {}),
      ...(hosted
        ? {
            createdByExternalIdentityId: { not: null },
            OR: [
              { expiresAt: { gt: now }, revokedAt: null },
              // A revoked export stays listed until its revoked policy is confirmed.
              { backend: "export", exportState: "revoking", filesDeletedAt: null },
            ],
          }
        : { createdByExternalIdentityId: null }),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...(page ? { take: page.take } : {}),
    include: { build: { select: { number: true } } },
  })
}
