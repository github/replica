import { createHash } from "node:crypto"

/** Ties a saved sign-in destination to the browser that started sign-in. */
export function bindSignInReturn(browserBinding: string, destination: string) {
  return `${createHash("sha256").update(browserBinding).digest("hex")}:${destination}`
}
