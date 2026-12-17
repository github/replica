import { createHmac } from "node:crypto"

/**
 * Signs a realtime ticket with the connection's current access-token digest. Only Hub and the
 * token holder can derive it, renewal rotates it, and no separate key or stored ticket is needed.
 */
export function signRealtimeTicket(tokenDigest: string, payload: string) {
  return createHmac("sha256", Buffer.from(tokenDigest, "hex"))
    .update(`canvas-realtime\0${payload}`)
    .digest("base64url")
}
