import type { PrismaClient } from "../../../../generated/prisma/client.ts"
import { createScriptedSeatAdapter } from "../../../../integrations/ensemble-seats/create-scripted-seat-adapter/index.ts"
import type { EnsembleRouteDependencies } from "../types.ts"

/**
 * Composes Ensemble with the scripted seat adapter. A deployment that runs real seats replaces the
 * adapter with one that calls its separately hosted seat service.
 */
export function createEnsembleRouteDependencies(input: {
  database: PrismaClient
}): EnsembleRouteDependencies {
  return { database: input.database, seats: createScriptedSeatAdapter() }
}
