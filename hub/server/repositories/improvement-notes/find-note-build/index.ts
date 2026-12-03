import type { Prisma } from "../../../generated/prisma/client.ts"

/** Finds a successful Build of the prototype that a new note can be anchored to. */
export function findNoteBuild(
  database: Prisma.TransactionClient,
  prototypeId: string,
  number: number,
) {
  return database.build.findFirst({
    where: { prototypeId, number, state: "successful" },
    select: { id: true, number: true },
  })
}
