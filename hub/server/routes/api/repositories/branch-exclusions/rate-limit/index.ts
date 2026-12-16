import { createHash } from "node:crypto"
import type { RequestHandler } from "express"

import type { BranchExclusionsRouteDependencies } from "../types.ts"

export function rateLimit(
  dependencies: BranchExclusionsRouteDependencies,
  operation: "branch-exclusions-read" | "branch-exclusions-propose",
): RequestHandler {
  return async (request, response, next) => {
    try {
      const subjectDigest = createHash("sha256")
        .update([operation, request.ip ?? request.socket.remoteAddress ?? "unknown"].join(":"))
        .digest("hex")
      if (await dependencies.checkRateLimit(operation, subjectDigest)) {
        next()
        return
      }
      response.set("Retry-After", "60").status(429).json({
        code: "rate_limited",
        error: "Too many branch-exclusion requests. Wait before trying again.",
      })
    } catch (error) {
      next(error)
    }
  }
}
