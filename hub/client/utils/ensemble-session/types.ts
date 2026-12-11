import type { z } from "zod"

import type {
  ensembleArtifactSchema,
  ensembleSeatContractSchema,
  ensembleSessionSchema,
  ensembleSessionsResponseSchema,
} from "./schemas"

export type EnsembleSessionsResponse = z.infer<typeof ensembleSessionsResponseSchema>
export type EnsembleSession = z.infer<typeof ensembleSessionSchema>
export type EnsembleArtifact = z.infer<typeof ensembleArtifactSchema>
export type EnsembleSeatContract = z.infer<typeof ensembleSeatContractSchema>
export type EnsembleSeatId = EnsembleSeatContract["id"]
