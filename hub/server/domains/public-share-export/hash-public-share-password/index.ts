import { randomBytes, scrypt } from "node:crypto"

import type { PublicSharePassword } from "../types.ts"

const cost = 16384
const blockSize = 8
const parallelization = 1

/** Hashes a share password for policy.json. Hub never exports the plaintext. */
export async function hashPublicSharePassword(password: string): Promise<PublicSharePassword> {
  if ([...password.normalize("NFC")].length < 8 || Buffer.byteLength(password) > 256) {
    throw new Error("A share password must have at least 8 characters and at most 256 bytes.")
  }
  const salt = randomBytes(16)
  const hash = await new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password.normalize("NFC"),
      salt,
      32,
      { N: cost, r: blockSize, p: parallelization, maxmem: 64 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  )
  return {
    algorithm: "scrypt",
    cost,
    blockSize,
    parallelization,
    salt: salt.toString("base64url"),
    hash: hash.toString("base64url"),
  }
}
