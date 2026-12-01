import type { Prisma } from "../../../generated/prisma/client.ts"

type LearningSettingChange =
  | {
      noteGrantId: string | null
      notesChangedAt: Date
      notesChangedByMembershipId: string
    }
  | {
      reviewCommentsTurnedOff: boolean
      reviewCommentsChangedAt: Date
      reviewCommentsChangedByMembershipId: string
    }
  | {
      reviewCommentGrantId: string
    }

export function saveRepositoryLearningSetting(
  database: Pick<Prisma.TransactionClient, "repositoryLearningSetting">,
  repositoryId: string,
  change: LearningSettingChange,
) {
  return database.repositoryLearningSetting.upsert({
    where: { repositoryId },
    create: { repositoryId, ...change },
    update: change,
  })
}
