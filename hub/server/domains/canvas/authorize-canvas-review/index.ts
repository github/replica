import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { readCanvasAuthority } from "../../../repositories/canvas/authority/index.ts"
import { findCanvasPrototype } from "../../../repositories/canvas/find-canvas-prototype/index.ts"
import { findCanvasGrant, verifyCanvasAccess } from "../../../repositories/canvas/grants/index.ts"
import { recordCanvasAudit } from "../../../repositories/canvas/record-audit/index.ts"
import { canvasRepositoryId, lockCanvasGrant } from "../../../repositories/canvas/records/index.ts"
import type { CanvasAuthorization } from "../authorization/index.ts"
import { accessPattern, canvasDigest, inactiveLifetime } from "../credentials/index.ts"

/**
 * Authorizes one canvas request for the connection's repository, which a path may name, and
 * optionally one of its prototypes. It uses the same grant, identity and live permission checks as the connection
 * read, so a review request costs no more than reading the prototype.
 */
export async function authorizeCanvasReview(
  database: PrismaClient,
  authority: CanvasAuthorization,
  secret: string,
  input: { repositoryId?: string; prototypeId?: number; interactive: boolean },
) {
  if (!accessPattern.test(secret)) return { status: "unauthorized" } as const
  const tokenDigest = canvasDigest(secret)
  const grant = await findCanvasGrant(database, tokenDigest)
  if (!grant) return { status: "unauthorized" } as const
  const repositoryId = canvasRepositoryId(grant.repository)
  if (input.repositoryId !== undefined && String(repositoryId) !== input.repositoryId)
    return { status: "hidden" } as const
  const reference = await readCanvasAuthority(database, grant)
  if (!reference) return { status: "unauthorized" } as const
  const permission = await authority.permission(reference, grant.repository)
  if (permission === "none") return { status: "forbidden" } as const
  const result = await authority.withRepository(
    reference,
    grant.repository,
    async (transaction, viewer) => {
      const extend = input.interactive && grant.refreshDigest !== null
      await lockCanvasGrant(transaction, grant.id, extend)
      const now = new Date()
      if (
        !(await verifyCanvasAccess(
          transaction,
          grant.id,
          tokenDigest,
          now,
          extend ? new Date(now.getTime() + inactiveLifetime) : undefined,
        ))
      )
        return null
      if (extend) {
        await recordCanvasAudit(transaction, {
          action: "canvas_connection.activity",
          outcome: "SUCCESS",
          source: "canvas",
          repositoryId: grant.repositoryId,
          connectionId: grant.id,
          actorMembershipId: viewer.membershipId,
        })
      }
      const prototype =
        input.prototypeId === undefined
          ? null
          : await findCanvasPrototype(transaction, grant.repositoryId, input.prototypeId)
      if (input.prototypeId !== undefined && !prototype) return { status: "hidden" } as const
      return {
        status: "ok",
        data: {
          grantId: grant.id,
          tokenDigest,
          viewer,
          permission,
          repository: {
            id: grant.repositoryId,
            canvasId: repositoryId,
            defaultBranch: grant.repository.defaultBranch,
            local: grant.repository.localPath !== null,
            githubRepositoryId: grant.repository.githubRepositoryId,
          },
          prototype,
        },
      } as const
    },
  )
  return result ?? ({ status: "unauthorized" } as const)
}
