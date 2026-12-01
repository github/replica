import { configureHostedSharingPolicy } from "../../../../domains/public-sharing/configure-hosted-sharing-policy/index.ts"
import { createPublicSharingService } from "../../../../domains/public-sharing/create-public-sharing-service/index.ts"
import { enqueuePublicShareExport } from "../../../../domains/public-sharing/enqueue-public-share-export/index.ts"
import { PublicSharingConfigurationError } from "../../../../domains/public-sharing/errors.ts"
import { readHostedPublicSharingEnabled } from "../../../../domains/public-sharing/read-hosted-public-sharing-enabled/index.ts"
import type { PublicShareExportSettings } from "../../../../domains/public-sharing/read-public-share-export-settings/index.ts"
import type { PublicShareExports } from "../../../../domains/public-sharing/types.ts"
import { createPublicShareExportStorage } from "../../../../integrations/azure-blob/create-public-share-export-storage/index.ts"
import { logger } from "../../../../integrations/pino/index.ts"
import { prisma } from "../../../../integrations/prisma/index.ts"
import type { PublicSharingRouteDependencies } from "../types.ts"

function createExports(
  environment: NodeJS.ProcessEnv,
  settings: PublicShareExportSettings,
): PublicShareExports {
  const databaseUrl = environment.DATABASE_URL
  if (!databaseUrl) {
    throw new PublicSharingConfigurationError("Public share exports require DATABASE_URL.")
  }
  return {
    origin: settings.origin,
    storage: createPublicShareExportStorage(settings.storage),
    enqueue: (shareLinkIds) => enqueuePublicShareExport({ databaseUrl, logger }, shareLinkIds),
    logger,
  }
}

export function createPublicSharingRouteDependencies(
  environment: NodeJS.ProcessEnv,
): Promise<PublicSharingRouteDependencies>
export function createPublicSharingRouteDependencies(
  environment: NodeJS.ProcessEnv,
  options: { hostedReady: boolean; exports?: PublicShareExportSettings } | undefined,
): Promise<PublicSharingRouteDependencies | undefined>
export async function createPublicSharingRouteDependencies(
  environment: NodeJS.ProcessEnv,
  options?: { hostedReady: boolean; exports?: PublicShareExportSettings },
) {
  if (!options) return createPublicSharingService(prisma, environment)
  if (options.hostedReady) {
    return createPublicSharingService(prisma, environment, {
      mode: "hosted",
      ...(options.exports ? { exports: createExports(environment, options.exports) } : {}),
    })
  }

  // Dropping a prerequisite must not leave the previous policy active.
  await configureHostedSharingPolicy(prisma, false)
  if (
    options.exports ||
    readHostedPublicSharingEnabled(environment.HUB_HOSTED_PUBLIC_SHARING_ENABLED)
  ) {
    throw new PublicSharingConfigurationError(
      options.exports
        ? "Public share exports require GitHub sign-in and repository permissions."
        : "Hosted public sharing requires GitHub repository permissions and configured Build previews.",
    )
  }
  return undefined
}
