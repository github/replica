import { maximumPublicSharePasswordBytes, minimumPublicSharePasswordCharacters } from "../types.ts"

/** True when a password has enough Unicode characters and fits the byte limit. */
export function isPublicSharePasswordLengthValid(password: string) {
  return (
    [...password.normalize("NFC")].length >= minimumPublicSharePasswordCharacters &&
    Buffer.byteLength(password) <= maximumPublicSharePasswordBytes
  )
}
