import { randomBytes, scrypt } from "node:crypto"

import {
  maximumPublicSharePasswordBytes,
  minimumPublicSharePasswordCharacters,
  type PublicSharePassword,
} from "../types.ts"

const cost = 16384
const blockSize = 8
const parallelization = 1

/** True when a password has enough characters and fits the byte limit. */
export function isPublicSharePasswordLengthValid(password: string) {
  return (
    [...password.normalize("NFC")].length >= minimumPublicSharePasswordCharacters &&
    Buffer.byteLength(password) <= maximumPublicSharePasswordBytes
  )
}

/** Hashes a share password for policy.json. Hub never exports the plaintext. */
export async function hashPublicSharePassword(password: string): Promise<PublicSharePassword> {
  if (!isPublicSharePasswordLengthValid(password)) {
    throw new Error(
      `A share password must have at least ${minimumPublicSharePasswordCharacters} characters and at most ${maximumPublicSharePasswordBytes} bytes.`,
    )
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
