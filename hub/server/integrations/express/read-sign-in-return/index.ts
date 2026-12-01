import type { Request } from "express"

import { bindSignInReturn } from "../bind-sign-in-return/index.ts"
import { isSignInReturnPath } from "../is-sign-in-return-path/index.ts"
import { readCookie } from "../read-cookie/index.ts"
import { signInReturnCookieName } from "../sign-in-return-cookie-name/index.ts"

/** Returns the saved destination only for the browser that started this sign-in. */
export function readSignInReturn(request: Pick<Request, "headers">, browserBinding: string) {
  const value = readCookie(request, signInReturnCookieName)
  const destination = value?.slice(value.indexOf(":") + 1)
  return value &&
    isSignInReturnPath(destination) &&
    value === bindSignInReturn(browserBinding, destination)
    ? destination
    : null
}
