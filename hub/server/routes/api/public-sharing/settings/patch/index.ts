import type { RequestHandler } from "express"
import { z } from "zod"

import { hashAuthenticationValue } from "../../../../../domains/authentication/hash-authentication-value/index.ts"
import { readHubSessionCookie } from "../../../../../integrations/express/read-hub-session-cookie/index.ts"
import type { CurrentSessionDependencies } from "../../../auth/types.ts"
import { readProductSession } from "../../../product/read-product-session/index.ts"
import { respondPublicSharingError } from "../../respond-public-sharing-error/index.ts"
import type { PublicSharingRouteDependencies } from "../../types.ts"

const bodySchema = z
  .object({
    operation: z.enum(["enable", "disable", "require_passwords", "allow_optional_passwords"]),
    confirmed: z.literal(true),
  })
  .strict()

const notices = {
  enable: "Public sharing is enabled.",
  disable: "Public sharing is disabled and existing links were revoked.",
  require_passwords:
    "Public links now need a password. Links without one stop opening until a password is added.",
  allow_optional_passwords: "Public links can now be created and kept without a password.",
}

export function patch(
  session: CurrentSessionDependencies,
  sharing: PublicSharingRouteDependencies,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const cookie = readHubSessionCookie(request)
      const initial = await readProductSession(cookie, session)
      if (!cookie || !initial) {
        response.status(401).json({ error: "Sign in to continue." })
        return
      }
      if (initial.role !== "ADMINISTRATOR") {
        response.status(403).json({ error: "Only Hub administrators can change public sharing." })
        return
      }
      const body = bodySchema.safeParse(request.body)
      if (!body.success) {
        response.status(422).json({ error: "Confirm the public sharing change." })
        return
      }
      const current = await readProductSession(cookie, session)
      if (
        !current ||
        current.membershipId !== initial.membershipId ||
        current.role !== "ADMINISTRATOR"
      ) {
        response.status(403).json({ error: "Only Hub administrators can change public sharing." })
        return
      }
      const { operation } = body.data
      if (operation === "enable" || operation === "disable") {
        await sharing.changeSettings(operation)
      } else {
        await sharing.changePasswordRequirement({
          requirement: operation === "require_passwords" ? "required" : "optional",
          sessionDigest: hashAuthenticationValue(cookie),
        })
      }
      response.json({ notice: notices[operation] })
    } catch (error) {
      if (!respondPublicSharingError(response, error)) next(error)
    }
  }
}
