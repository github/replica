import { timingSafeEqual } from "node:crypto"

import type { Prisma } from "../../../generated/prisma/client.ts"
import { findActiveCanvasGrant } from "../../../repositories/canvas/find-active-canvas-grant/index.ts"
import { realtimeProtocol, realtimeTicketPrefix } from "../constants.ts"
import { signRealtimeTicket } from "../sign-realtime-ticket/index.ts"

const ticketPattern =
  /^replica-canvas\.([1-9]\d{0,9})\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([1-9]\d{0,11})\.([A-Za-z0-9_-]{43})$/

export interface CanvasRealtimeIdentity {
  grantId: number
  repositoryId: string
  prototypeId: string
}

/**
 * Admits a canvas WebSocket by the ticket in its subprotocols. The ticket must be unexpired and
 * signed for the connection's current access token.
 */
export async function authenticateRealtimeTicket(
  database: Prisma.TransactionClient,
  protocols: string | undefined,
  now = Date.now(),
): Promise<CanvasRealtimeIdentity | null> {
  const offered = (protocols ?? "").split(",").map((value) => value.trim())
  const ticket = offered.find(
    (value) => value.startsWith(realtimeTicketPrefix) && value !== realtimeProtocol,
  )
  const match = offered.includes(realtimeProtocol) && ticket ? ticketPattern.exec(ticket) : null
  if (!match) return null
  const [, id, prototypeId, expiresAt, signature] = match
  // Connection IDs are 32-bit; a larger forged ID must fail like any other unknown ticket.
  if (Number(expiresAt) * 1000 <= now || Number(id) > 2_147_483_647) return null
  const grant = await findActiveCanvasGrant(database, Number(id), true)
  if (!grant) return null
  const expected = Buffer.from(
    signRealtimeTicket(grant.tokenDigest, `${id}.${prototypeId}.${expiresAt}`),
  )
  const received = Buffer.from(signature!)
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null
  return { grantId: grant.id, repositoryId: grant.repositoryId, prototypeId: prototypeId! }
}
