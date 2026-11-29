import { createHmac } from "node:crypto"

import { openPublicShareProof, type PublicShareManifest, type PublicSharePolicy } from "../types.ts"

/**
 * Returns the cookie value that lets a browser open a share's files. A password link's proof is
 * keyed by its stored hash, so changing or removing the password ends existing password sessions.
 */
export function createPublicShareProof(
  manifest: Pick<PublicShareManifest, "shareId" | "mount">,
  policy: Pick<PublicSharePolicy, "password">,
): string {
  if (!policy.password) return openPublicShareProof
  return createHmac("sha256", Buffer.from(policy.password.hash, "base64url"))
    .update(`replica-public-share-v1\n${manifest.shareId}\n${manifest.mount}`)
    .digest("base64url")
}
