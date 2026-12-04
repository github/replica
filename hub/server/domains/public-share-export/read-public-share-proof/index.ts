import { timingSafeEqual } from "node:crypto"

import { createPublicShareProof } from "../create-public-share-proof/index.ts"
import { allowedClockSkew } from "./constants.ts"
import {
  maximumPublicShareCookieLifetime,
  openPublicShareProof,
  type PublicShareManifest,
  type PublicSharePolicy,
} from "../types.ts"

/**
 * Returns when a share cookie's proof was issued, or null when it does not open this share now.
 * A share without a password opens with the open proof only while its policy allows that, and its
 * proof reports `now` because it has no issue time.
 */
export function readPublicShareProof(
  proof: string,
  manifest: Pick<PublicShareManifest, "shareId" | "mount">,
  policy: Pick<PublicSharePolicy, "password" | "passwordOptional">,
  now: number,
): { issuedAt: number } | null {
  if (!policy.password) {
    return policy.passwordOptional && proof === openPublicShareProof ? { issuedAt: now } : null
  }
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
