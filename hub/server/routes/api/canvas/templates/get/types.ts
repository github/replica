import type { ArtifactStorage } from "../../../../../domains/artifacts/create-artifact-storage/types.ts"
import type { CanvasAuthorization } from "../../../../../domains/canvas/authorization/index.ts"
import type { PrismaClient } from "../../../../../generated/prisma/client.ts"
import type { WorkspaceProductRouteDependencies } from "../../../product/types.ts"

export interface CanvasTemplateDependencies {
  load(): Promise<{ prisma: PrismaClient; authority: CanvasAuthorization }>
  findBuild: NonNullable<WorkspaceProductRouteDependencies["templates"]>["findBuild"]
  isRepositoryVisible: WorkspaceProductRouteDependencies["isRepositoryVisible"]
  storage?: Pick<ArtifactStorage, "read">
}
