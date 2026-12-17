import type { Request } from "express"

import { readHubSessionCookie } from "../../../../integrations/express/read-hub-session-cookie/index.ts"
import { hashAuthenticationValue } from "../../../../domains/authentication/hash-authentication-value/index.ts"
import { readProductSession } from "../../product/read-product-session/index.ts"
import type { DecisionModelRouteDependencies } from "../types.ts"

export async function readDecisionModelSession(
  request: Request,
  dependencies: DecisionModelRouteDependencies,
) {
  const cookie = readHubSessionCookie(request)
  const session = await readProductSession(cookie, dependencies.currentSession)
  return session && cookie ? { ...session, sessionDigest: hashAuthenticationValue(cookie) } : null
}
