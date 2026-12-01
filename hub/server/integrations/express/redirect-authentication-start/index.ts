import type { Response } from "express"

import { browserAuthenticationCookieName } from "../browser-authentication-cookie-name/index.ts"
import { bindSignInReturn } from "../bind-sign-in-return/index.ts"
import { clearAuthenticationCookie } from "../clear-authentication-cookie/index.ts"
import { createAuthenticationCookie } from "../create-authentication-cookie/index.ts"
import { githubRepositoryDenialCookieName } from "../github-repository-denial-cookie-name/index.ts"
import { signInReturnCookieName } from "../sign-in-return-cookie-name/index.ts"

export function redirectAuthenticationStart(
  response: Response,
  secureCookie: boolean,
  result: {
    authorizationUrl: string
    browserBinding: string
    expiresAt: Date
  },
  returnTo?: string,
): void {
  response.setHeader("Set-Cookie", [
    createAuthenticationCookie({
      expiresAt: result.expiresAt,
      name: browserAuthenticationCookieName(secureCookie),
      secure: secureCookie,
      value: result.browserBinding,
    }),
    clearAuthenticationCookie(githubRepositoryDenialCookieName, secureCookie),
    ...(returnTo
      ? [
          createAuthenticationCookie({
            expiresAt: result.expiresAt,
            name: signInReturnCookieName,
            secure: secureCookie,
            value: bindSignInReturn(result.browserBinding, returnTo),
          }),
        ]
      : []),
  ])
  response.redirect(303, result.authorizationUrl)
}
