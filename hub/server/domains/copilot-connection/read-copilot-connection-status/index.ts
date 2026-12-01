import { getCopilotConnectionState } from "../../../repositories/copilot-connection-states/get-copilot-connection-state/index.ts"
import { getCopilotConnection } from "../../../repositories/copilot-connections/get-copilot-connection/index.ts"
import { isEffectiveAdministrator } from "../../../repositories/memberships/is-effective-administrator/index.ts"
import { getCopilotConnectionStatus } from "../get-copilot-connection-status/index.ts"
import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Reads the saved Copilot connection and decides whether Hub can use it now. Returns
 * null when the connection state is missing, so each caller picks how to handle that.
 */
export async function readCopilotConnectionStatus(
  database: Pick<
    Prisma.TransactionClient,
    "copilotConnection" | "copilotConnectionState" | "membership"
  >,
  credentialProvider: Parameters<typeof getCopilotConnectionStatus>[1],
) {
  const connection = await getCopilotConnection(database)
  const state = await getCopilotConnectionState(database)
  if (!state) return null
  const status = getCopilotConnectionStatus(
    connection
      ? {
          connectedBy: {
            login: connection.connectedByMembership.user.profile?.login ?? null,
            membershipId: connection.connectedByMembershipId,
            name: connection.connectedByMembership.user.profile?.name ?? null,
          },
          credentialDigest: connection.credentialDigest,
          credentialProvider: connection.credentialProvider,
          verifiedAt: connection.verifiedAt,
        }
      : null,
    credentialProvider,
    connection
      ? await isEffectiveAdministrator(database, connection.connectedByMembershipId)
      : false,
    {
      credentialDigest: state.refusedCredentialDigest,
      credentialProvider: state.refusedCredentialProvider,
      refusedAt: state.refusedAt,
    },
  )
  return { connection, state, status }
}
