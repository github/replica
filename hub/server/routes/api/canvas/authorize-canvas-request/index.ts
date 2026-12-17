import type { Request, Response } from "express"
import { z } from "zod"

import type { CanvasAuthorization } from "../../../../domains/canvas/authorization/index.ts"
import { authorizeCanvasReview } from "../../../../domains/canvas/authorize-canvas-review/index.ts"
import type { PrismaClient } from "../../../../generated/prisma/client.ts"

const repositoryParameter = z.string().regex(/^[1-9]\d{0,15}$/)
const prototypeParameter = z.coerce.number().int().positive().max(2_147_483_647)

export type CanvasScope = Extract<
  Awaited<ReturnType<typeof authorizeCanvasReview>>,
  { status: "ok" }
>["data"]

function fail(response: Response, status: number, error: string): undefined {
  response.status(status).json({ error })
  return undefined
}

/**
 * Authorizes a canvas request by its bearer token for the repository and prototype its path
 * names, if any, and answers the failure itself. Returns the scope, or nothing after a failure.
 */
export async function authorizeCanvasRequest(
  request: Request,
  response: Response,
  load: () => Promise<{ prisma: PrismaClient; authority: CanvasAuthorization }>,
  withPrototype: boolean,
): Promise<CanvasScope | undefined> {
  response.set("Cache-Control", "private, no-store")
  const repositoryId =
    request.params.repositoryId === undefined
      ? undefined
      : repositoryParameter.safeParse(request.params.repositoryId)
  const prototypeId = withPrototype
    ? prototypeParameter.safeParse(request.params.prototypeId)
    : undefined
  if (repositoryId?.success === false || prototypeId?.success === false) {
    fail(response, 400, "Invalid Canvas request.")
    return
  }
  const header = request.get("Authorization")
  const { prisma, authority } = await load()
  const result = await authorizeCanvasReview(
    prisma,
    authority,
    header?.startsWith("Bearer ") ? header.slice(7) : "",
    {
      repositoryId: repositoryId?.data,
      prototypeId: prototypeId?.data,
      interactive: request.get("X-Replica-Canvas-Activity") === "interactive",
    },
  )
  if (result.status === "unauthorized")
    return fail(response, 401, "Canvas connection is no longer active.")
  if (result.status === "forbidden") return fail(response, 403, "Repository access was denied.")
  if (result.status === "hidden" || (withPrototype && !result.data.prototype))
    return fail(response, 404, "Canvas repository or prototype was not found.")
  return result.data
}
