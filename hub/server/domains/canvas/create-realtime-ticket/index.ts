import { realtimeTicketLifetimeSeconds, realtimeTicketPrefix } from "../constants.ts"
import { signRealtimeTicket } from "../sign-realtime-ticket/index.ts"

/** Issues a short-lived WebSocket subprotocol ticket for one connection and prototype. */
export function createRealtimeTicket(
  grant: { id: number; tokenDigest: string },
  prototypeId: string,
  now = Date.now(),
) {
  const expiresAt = Math.floor(now / 1000) + realtimeTicketLifetimeSeconds
  const payload = `${grant.id}.${prototypeId}.${expiresAt}`
  return `${realtimeTicketPrefix}${payload}.${signRealtimeTicket(grant.tokenDigest, payload)}`
}
