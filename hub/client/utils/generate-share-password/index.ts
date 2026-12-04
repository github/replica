/** Letters and digits without look-alikes (0 and O, 1, l and I), so a password can be read aloud. */
export const sharePasswordAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"

/** 20 characters from 57 symbols give about 116 bits of entropy. */
export const generatedSharePasswordLength = 20

// The largest multiple of the alphabet size that fits in a byte. Bytes at or above it are
// discarded, so every character is equally likely.
const unbiasedByteLimit = 256 - (256 % sharePasswordAlphabet.length)

/** Returns a random share password from the browser's cryptographic random source. */
export function generateSharePassword(
  length = generatedSharePasswordLength,
  fillRandom: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer> = (bytes) =>
    crypto.getRandomValues(bytes),
) {
  let password = ""
  while (password.length < length) {
    for (const byte of fillRandom(new Uint8Array(length * 2))) {
      if (byte >= unbiasedByteLimit) continue
      password += sharePasswordAlphabet[byte % sharePasswordAlphabet.length]
      if (password.length === length) break
    }
  }
  return password
}
