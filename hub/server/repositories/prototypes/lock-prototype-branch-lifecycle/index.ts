import type { Prisma } from "../../../generated/prisma/client.ts"

export async function lockPrototypeBranchLifecycle(
  database: Pick<Prisma.TransactionClient, "$executeRaw">,
  input: {
    repositoryScope: string
    branchName: string
  },
) {
  const key = `replica:prototype-branch:${input.repositoryScope}:${input.branchName}`
  await database.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))
  `
}
