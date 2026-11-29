import { scrypt, timingSafeEqual } from "node:crypto"

import type { PublicSharePassword } from "../types.ts"

/** Checks a submitted password against the hash in a share's policy. */
export async function verifyPublicSharePassword(
  password: string,
  stored: PublicSharePassword,
): Promise<boolean> {
  if (!password || Buffer.byteLength(password) > 256) return false
  const expected = Buffer.from(stored.hash, "base64url")
  const actual = await new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password.normalize("NFC"),
      Buffer.from(stored.salt, "base64url"),
      expected.byteLength,
      {
        N: stored.cost,
        r: stored.blockSize,
        p: stored.parallelization,
        maxmem: 64 * 1024 * 1024,
      },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  )
  return timingSafeEqual(actual, expected)
}
