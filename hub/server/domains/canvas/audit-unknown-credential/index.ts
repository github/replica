import { reserveAuthenticationRateLimit } from "../../../repositories/authentication-rate-limits/reserve-authentication-rate-limit/index.ts"
import type { AuthenticationRateLimitDatabase } from "../../../repositories/authentication-rate-limits/reserve-authentication-rate-limit/types.ts"

// Audits only the first unknown credential per client and operation each hour, so invalid tokens
// cannot write unbounded audit records.
export async function auditUnknownCanvasCredential(
  database: AuthenticationRateLimitDatabase,
  operation: "pairing-consume" | "renewal" | "revoke",
  client: string,
) {
  const { allowed } = await reserveAuthenticationRateLimit(database, {
    operation: `canvas-unknown-${operation}`,
    subjectDigest: client,
    auditFirstDenial: false,
    limit: 1,
    windowSeconds: 60 * 60,
  })
  return allowed
}
