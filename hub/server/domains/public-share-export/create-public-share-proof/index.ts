import { createHmac } from "node:crypto"

import { openPublicShareProof, type PublicShareManifest, type PublicSharePolicy } from "../types.ts"

/**
 * Returns the cookie value that lets a browser open a share's files. A password link's proof is
 * keyed by its stored hash, so changing or removing the password ends existing password sessions.
 * It also signs when the password was entered, so a copied proof stops working after the cookie
 * lifetime even if the browser keeps it longer.
 */
export function createPublicShareProof(
  manifest: Pick<PublicShareManifest, "shareId" | "mount">,
  policy: Pick<PublicSharePolicy, "password">,
  issuedAt: number,
): string {
  if (!policy.password) return openPublicShareProof
  const issuedAtSeconds = Math.floor(issuedAt / 1000)
  const signature = createHmac("sha256", Buffer.from(policy.password.hash, "base64url"))
    .update(`replica-public-share-v2\n${manifest.shareId}\n${manifest.mount}\n${issuedAtSeconds}`)
    .digest("base64url")
  return `${issuedAtSeconds}.${signature}`
}
