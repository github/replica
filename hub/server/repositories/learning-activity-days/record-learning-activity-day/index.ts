import { Prisma } from "../../../generated/prisma/client.ts"

/** Compute the UTC day in PostgreSQL so the connection's timezone cannot shift it. */
export function recordLearningActivityDay(
  database: Pick<Prisma.TransactionClient, "$executeRaw">,
  runId: string,
) {
  return database.$executeRaw(Prisma.sql`
    INSERT INTO learning_activity_days AS day
      (id, repository_id, date, runs, comments_analyzed, comments_tagged, suggestions)
    SELECT gen_random_uuid(), repository_id,
           (COALESCE(started_at, created_at) AT TIME ZONE 'UTC')::date, 1,
           comments_considered, comments_labeled, suggestions
    FROM learning_runs WHERE id = ${runId}::uuid
    ON CONFLICT (repository_id, date) DO UPDATE SET
      runs = day.runs + 1,
      comments_analyzed = day.comments_analyzed + EXCLUDED.comments_analyzed,
      comments_tagged = day.comments_tagged + EXCLUDED.comments_tagged,
      suggestions = day.suggestions + EXCLUDED.suggestions,
      updated_at = CURRENT_TIMESTAMP
  `)
}
