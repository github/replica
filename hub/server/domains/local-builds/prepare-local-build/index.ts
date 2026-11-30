import { Prisma, type PrismaClient } from "../../../generated/prisma/client.ts"
import { prepareLocalBuild as prepareRegisteredBuild } from "../../../repositories/local-builds/prepare-local-build/index.ts"
import type { PrepareLocalBuildInput } from "../../../repositories/local-builds/prepare-local-build/types.ts"
import { registerLocalRepository } from "../../../repositories/local-repositories/register-local-repository/index.ts"
import { recordAnalyticsEvent } from "../../analytics/record-event/index.ts"

/** Register the checkout and prepare its Build atomically, including after a retry. */
export async function prepareLocalBuild(database: PrismaClient, input: PrepareLocalBuildInput) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await database.$transaction(
        async (transaction) => {
          const repository = await registerLocalRepository(transaction, input)
          return prepareRegisteredBuild(transaction, repository, input, (tx, activity) =>
            recordAnalyticsEvent(tx, { ...activity, eventName: "prototype_registered" }),
          )
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
    } catch (error) {
      if (
        attempt < 2 &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2002" || error.code === "P2034")
      )
        continue
      throw error
    }
  }
}
