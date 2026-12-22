import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { readableReviewThread } from "../review-thread-visibility/index.ts"

/**
 * The review threads that say something about one prototype's Build: threads left on it,
 * threads on the Build before it that it may answer, and older threads with replies while
 * it was the newest Build. Each comes with reaction counts on its comments that still
 * exist, keyed by public comment ID. Newest threads come first, since a scorer may not
 * have room for all of them. When a newer Build exists, until says when it started, so
 * the scorer can leave out later replies that may be about that newer work. Returns null
 * when the commit has no successful Build.
 */
export async function listLearningScoreReviewThreads(
  database: Pick<PrismaClient, "build" | "reviewThread">,
  input: { prototypeId: string; commitSha: string },
) {
  const builds = await database.build.findMany({
    where: { prototypeId: input.prototypeId, state: "successful" },
    select: { id: true, number: true, commitSha: true, workflowCreatedAt: true, createdAt: true },
  })
  function started(build: (typeof builds)[number]) {
    return (build.workflowCreatedAt ?? build.createdAt).getTime()
  }
  // Build numbers follow the order Hub found the runs, so order by when each started.
  builds.sort((left, right) => started(left) - started(right) || left.id.localeCompare(right.id))
  const index = builds.findIndex((build) => build.commitSha === input.commitSha)
  const build = builds[index]
  if (!build) return null
  const previous = builds[index - 1]
  const next = builds[index + 1]
  const threads = await database.reviewThread.findMany({
    where: {
      prototypeId: input.prototypeId,
      AND: [readableReviewThread()],
      OR: [
        { buildId: { in: [build.id, ...(previous ? [previous.id] : [])] } },
        {
          comments: {
            some: {
              rootId: { not: null },
              createdAt: {
                gt: new Date(started(build)),
                ...(next ? { lt: new Date(started(next)) } : {}),
              },
            },
          },
        },
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 100,
    select: {
      comments: {
        select: {
          publicId: true,
          rootId: true,
          deletedAt: true,
          learningRedactionActor: true,
          reactions: { select: { content: true } },
        },
      },
    },
  })
  return {
    scoredBuildNumber: build.number,
    ...(next ? { until: new Date(started(next)).toISOString() } : {}),
    threads: threads.flatMap((thread) => {
      const root = thread.comments.find((comment) => comment.rootId === null)
      if (!root) return []
      const reactions: Record<string, Record<string, number>> = {}
      for (const comment of thread.comments) {
        if (comment.deletedAt || comment.learningRedactionActor) continue
        for (const { content } of comment.reactions) {
          const counts = (reactions[String(comment.publicId)] ??= {})
          counts[content] = (counts[content] ?? 0) + 1
        }
      }
      return [{ id: root.publicId, ...(Object.keys(reactions).length ? { reactions } : {}) }]
    }),
  }
}
