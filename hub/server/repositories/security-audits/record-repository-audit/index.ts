import type { Prisma } from "../../../generated/prisma/client.ts"

export async function recordRepositoryAudit(
  database: Pick<Prisma.TransactionClient, "securityAudit">,
  input: {
    repositoryId: string
    actorMembershipId: string
    action:
      | "prototype.registered"
      | "prototype.deleted"
      | "share_link.created"
      | "share_link.revoked"
      | "share_link.password_changed"
      | "repository.branch_exclusions.created"
      | "repository.branch_exclusions.partial"
      | "repository.branch_exclusions.uncertain"
    targetId: string
  },
) {
  await database.securityAudit.create({
    data: {
      repositoryId: input.repositoryId,
      action: input.action,
      context: { actorMembershipId: input.actorMembershipId },
      outcome:
        input.action === "repository.branch_exclusions.partial" ||
        input.action === "repository.branch_exclusions.uncertain"
          ? "FAILURE"
          : "SUCCESS",
      targetId: input.targetId,
      targetType: input.action.startsWith("prototype.")
        ? "prototype"
        : input.action.startsWith("repository.")
          ? "repository_settings"
          : "share_link",
    },
  })
}
