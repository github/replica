import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { EnsembleSeatAdapter } from "../../../domains/ensemble/seat-adapter-types.ts"
import type { CurrentSessionDependencies } from "../auth/types.ts"
import type { ProductRouteDependencies, ReviewRouteDependencies } from "../product/types.ts"

/** Created only when Ensemble is enabled; when it is absent, no Ensemble route is mounted. */
export interface EnsembleRouteDependencies {
  database: PrismaClient
  seats: EnsembleSeatAdapter
}

export interface MountedEnsembleDependencies extends EnsembleRouteDependencies {
  applicationOrigin: string
  session: CurrentSessionDependencies
  review: ReviewRouteDependencies
  isRepositoryVisible: ProductRouteDependencies["isRepositoryVisible"]
}
