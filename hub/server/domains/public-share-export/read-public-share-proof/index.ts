import { timingSafeEqual } from "node:crypto"

import { createPublicShareProof } from "../create-public-share-proof/index.ts"
import {
  maximumPublicShareCookieLifetime,
  openPublicShareProof,
  type PublicShareManifest,
  type PublicSharePolicy,
} from "../types.ts"

// Allows for a reader whose clock runs slightly behind the one that issued the proof.
const allowedClockSkew = 60_000

/**
 * Returns when a share cookie's proof was issued, or null when it does not open this share now.
 * Open links have no issue time, so their proofs report `now`.
 */
export function readPublicShareProof(
  proof: string,
  manifest: Pick<PublicShareManifest, "shareId" | "mount">,
  policy: Pick<PublicSharePolicy, "password">,
  now: number,
): { issuedAt: number } | null {
  if (!policy.password) return proof === openPublicShareProof ? { issuedAt: now } : null
  const match = /^(\d{1,12})\./.exec(proof)
  if (!match) return null
  const issuedAt = Number(match[1]) * 1000
  if (issuedAt > now + allowedClockSkew || now - issuedAt >= maximumPublicShareCookieLifetime) {
    return null
  }
  const expected = Buffer.from(createPublicShareProof(manifest, policy, issuedAt))
  const actual = Buffer.from(proof)
  return actual.byteLength === expected.byteLength && timingSafeEqual(actual, expected)
    ? { issuedAt }
    : null
}
