import { randomUUID } from "node:crypto"
import type { RequestHandler } from "express"
import { z } from "zod"

import {
  AdmissionDeniedError,
  AdmissionUnavailableError,
  SessionTerminationConflictError,
} from "../../../../../domains/admission/errors.ts"
import { AuthenticationProofError } from "../../../../../domains/authentication/errors.ts"
import { createOpaqueValue } from "../../../../../domains/authentication/create-opaque-value/index.ts"
import { hashAuthenticationValue } from "../../../../../domains/authentication/hash-authentication-value/index.ts"
import { browserAuthenticationCookieName } from "../../../../../integrations/express/browser-authentication-cookie-name/index.ts"
import { clearAuthenticationCookie } from "../../../../../integrations/express/clear-authentication-cookie/index.ts"
import { createAuthenticationCookie } from "../../../../../integrations/express/create-authentication-cookie/index.ts"
import { githubRepositoryDenialCookieName } from "../../../../../integrations/express/github-repository-denial-cookie-name/index.ts"
import {
  hubSessionCookieName,
  secureHubSessionCookieName,
} from "../../../../../integrations/express/hub-session-cookie-name/index.ts"
import { readCookie } from "../../../../../integrations/express/read-cookie/index.ts"
import { readHubSessionCookie } from "../../../../../integrations/express/read-hub-session-cookie/index.ts"
import { readSignInReturn } from "../../../../../integrations/express/read-sign-in-return/index.ts"
import { signInReturnCookieName } from "../../../../../integrations/express/sign-in-return-cookie-name/index.ts"
import { githubLoginPattern } from "../../../../../utils/github-login-pattern/index.ts"
import { summarizeError } from "../../../../../utils/logging/summarize-error/index.ts"
import type { AuthenticationCallbackDependencies } from "../../types.ts"

const querySchema = z
  .object({
    code: z.string().min(1).max(2_048),
    iss: z.string().min(1).max(500).optional(),
    session_state: z.string().min(1).max(500).optional(),
    state: z.string().min(32).max(200),
  })
  .strict()
const browserBindingSchema = z.string().min(32).max(200)

export function get(
  dependencies: AuthenticationCallbackDependencies,
  applicationOrigin: string,
): RequestHandler {
  const host = new URL(applicationOrigin).host
  const browserCookie = browserAuthenticationCookieName(dependencies.secureCookie)
  return async (request, response, next) => {
    if (dependencies.secureCookie && (!request.secure || request.get("host") !== host)) {
      response.sendStatus(404)
      return
    }

    const query = querySchema.safeParse(request.query)
    const browserBinding = browserBindingSchema.safeParse(readCookie(request, browserCookie))
    if (
      !query.success ||
      !browserBinding.success ||
      (query.data.iss !== undefined && query.data.iss !== dependencies.callbackIssuer)
    ) {
      response.setHeader(
        "Set-Cookie",
        clearAuthenticationCookie(browserCookie, dependencies.secureCookie),
      )
      response.redirect(303, "/?authentication=denied")
      return
    }
    let githubLogin: string | undefined
    try {
      const completed = await dependencies.complete({
        browserBinding: browserBinding.data,
        code: query.data.code,
        state: query.data.state,
      })
      if (completed.purpose === "REPOSITORY_ANALYTICS") {
        throw new AuthenticationProofError(
          "attempt_invalid",
          "Use the repository authorization flow.",
        )
      }
      githubLogin = completed.githubLogin
      if (completed.purpose === "ADMINISTRATOR_MANAGEMENT") {
        const hubSessionValue = readHubSessionCookie(request)
        if (
          !completed.sensitiveAuthorizationId ||
          !hubSessionValue ||
          !dependencies.verifyAdministratorAuthorization
        ) {
          throw new AuthenticationProofError(
            "attempt_invalid",
            "The administrator authorization is no longer available.",
          )
        }
        response.setHeader(
          "Set-Cookie",
          clearAuthenticationCookie(browserCookie, dependencies.secureCookie),
        )
        const operation = await dependencies.verifyAdministratorAuthorization({
          authorizationAttemptId: completed.proof.authorizationAttemptId,
          externalIdentityId: completed.proof.externalIdentityId,
          providerAssignment: completed.providerAssignment,
          sessionDigest: hashAuthenticationValue(hubSessionValue),
          sensitiveAuthorizationId: completed.sensitiveAuthorizationId,
        })
        if (!operation) {
          throw new AuthenticationProofError(
            "attempt_invalid",
            "The administrator authorization is no longer available.",
          )
        }
        response.redirect(
          303,
          operation === "END_ALL_HUB_SESSIONS"
            ? `/settings/sessions/confirm?authorizationId=${completed.sensitiveAuthorizationId}`
            : operation === "CONNECT_COPILOT" || operation === "DISCONNECT_COPILOT"
              ? `/settings/copilot/confirm?authorizationId=${completed.sensitiveAuthorizationId}`
              : `/settings/administrators/confirm?authorizationId=${completed.sensitiveAuthorizationId}`,
        )
        return
      }
      const sessionValue = createOpaqueValue()
      const sessionId = randomUUID()
      const admitted = await dependencies.admit({
        proof: completed.proof,
        providerAssignment: completed.providerAssignment,
        repositoryAccess: completed.repositoryAccess,
        sessionDigest: hashAuthenticationValue(sessionValue),
        sessionId,
      })
      // On HTTPS a sibling host can set the legacy cookie, so only the host-only cookie is trusted.
      const legacySessionValue = readCookie(request, hubSessionCookieName)
      const previousSessionValue = dependencies.secureCookie
        ? readCookie(request, secureHubSessionCookieName)
        : legacySessionValue
      const unchainedSessionValue =
        dependencies.secureCookie && legacySessionValue !== previousSessionValue
          ? legacySessionValue
          : null
      try {
        await dependencies.replaceSessions({
          previousDigest: previousSessionValue
            ? hashAuthenticationValue(previousSessionValue)
            : null,
          sessionId,
          unchainedDigests: unchainedSessionValue
            ? [hashAuthenticationValue(unchainedSessionValue)]
            : [],
        })
      } catch (error) {
        // The browser never receives the new session's cookie, so it must not stay active.
        await dependencies
          .endSession(hashAuthenticationValue(sessionValue))
          .catch((cleanupError: unknown) =>
            request.log.warn(
              { error: summarizeError(cleanupError) },
              "Undelivered Hub session could not be ended",
            ),
          )
        throw error
      }
      const returnTo =
        completed.purpose === "SIGN_IN" ? readSignInReturn(request, browserBinding.data) : null
      response.setHeader("Set-Cookie", [
        clearAuthenticationCookie(browserCookie, dependencies.secureCookie),
        ...(readCookie(request, signInReturnCookieName) === null
          ? []
          : [clearAuthenticationCookie(signInReturnCookieName, dependencies.secureCookie)]),
        ...(dependencies.secureCookie
          ? [clearAuthenticationCookie(hubSessionCookieName, true)]
          : []),
        createAuthenticationCookie({
          expiresAt: admitted.expiresAt,
          name: dependencies.secureCookie ? secureHubSessionCookieName : hubSessionCookieName,
          secure: dependencies.secureCookie,
          value: sessionValue,
        }),
      ])
      response.redirect(303, returnTo ?? "/?authentication=success")
    } catch (error) {
      if (error instanceof AdmissionUnavailableError) {
        response.setHeader(
          "Set-Cookie",
          clearAuthenticationCookie(browserCookie, dependencies.secureCookie),
        )
        response.setHeader("Retry-After", "1")
        response
          .status(503)
          .type("text/plain")
          .send(
            readHubSessionCookie(request)
              ? "Verification is temporarily unavailable. Return to Hub settings and start the administrator action again."
              : "Sign-in is temporarily unavailable. Return to Replica Hub and start sign-in again.",
          )
        return
      }
      if (error instanceof SessionTerminationConflictError) {
        response.setHeader(
          "Set-Cookie",
          clearAuthenticationCookie(browserCookie, dependencies.secureCookie),
        )
        response.setHeader("Retry-After", "1")
        response
          .status(503)
          .type("text/plain")
          .send(
            "Sign-in is temporarily unavailable. Return to Replica Hub and start sign-in again.",
          )
        return
      }
      if (error instanceof AdmissionDeniedError || error instanceof AuthenticationProofError) {
        const noAccess =
          error instanceof AdmissionDeniedError && error.reason === "no_repository_access"
        const cookies = [clearAuthenticationCookie(browserCookie, dependencies.secureCookie)]
        if (
          noAccess &&
          githubLogin &&
          githubLoginPattern.test(githubLogin) &&
          dependencies.createGitHubRepositoryDenialNotice
        ) {
          const notice = dependencies.createGitHubRepositoryDenialNotice(githubLogin)
          cookies.push(
            createAuthenticationCookie({
              ...notice,
              name: githubRepositoryDenialCookieName,
              secure: dependencies.secureCookie,
            }),
          )
        }
        response.setHeader("Set-Cookie", cookies)
        response.redirect(303, noAccess ? "/signed-in/no-access" : "/?authentication=denied")
        return
      }
      next(error)
    }
  }
}
