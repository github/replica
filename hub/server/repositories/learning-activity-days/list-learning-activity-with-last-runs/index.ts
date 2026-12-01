import { Prisma } from "../../../generated/prisma/client.ts"

interface ActivityRow {
  date: Date
  runs: number
  commentsAnalyzed: number
  commentsTagged: number
  suggestions: number
  state: "SUCCEEDED" | "FAILED" | null
  startedAt: Date | null
  scheduled: boolean | null
  login: string | null
}

/**
 * Read totals and their latest finished run in one snapshot. If pruning removed
 * part of a day, an older retained run cannot prove who last started a run.
 */
export async function listLearningActivityWithLastRuns(
  database: Pick<Prisma.TransactionClient, "$queryRaw">,
  repositoryId: string,
  from: Date,
  through: Date,
) {
  const firstDay = from.toISOString().slice(0, 10)
  const lastDay = through.toISOString().slice(0, 10)
  const rows = await database.$queryRaw<ActivityRow[]>(Prisma.sql`
    WITH finished AS (
      SELECT (COALESCE(started_at, created_at) AT TIME ZONE 'UTC')::date AS day,
             COALESCE(started_at, created_at) AS started, number, state, scheduled, requested_by_id
      FROM learning_runs
      WHERE repository_id = ${repositoryId}::uuid AND state IN ('SUCCEEDED', 'FAILED')
    ), latest AS (
      SELECT DISTINCT ON (day) day, started, state, scheduled, requested_by_id,
             COUNT(*) OVER (PARTITION BY day) AS retained
      FROM finished
      WHERE day BETWEEN ${firstDay}::date AND ${lastDay}::date
      ORDER BY day, started DESC, number DESC
    )
    SELECT d.date, d.runs, d.comments_analyzed AS "commentsAnalyzed",
           d.comments_tagged AS "commentsTagged", d.suggestions, latest.state,
           latest.started AT TIME ZONE 'UTC' AS "startedAt", latest.scheduled, p.login
    FROM learning_activity_days d
    LEFT JOIN latest ON latest.day = d.date AND latest.retained = d.runs
    LEFT JOIN user_profiles p ON p.user_id = latest.requested_by_id
    WHERE d.repository_id = ${repositoryId}::uuid
      AND d.date BETWEEN ${firstDay}::date AND ${lastDay}::date
    ORDER BY d.date
  `)
  return rows.map(({ date, state, startedAt, scheduled, login, ...counts }) => ({
    date: date.toISOString().slice(0, 10),
    ...counts,
    ...(state && startedAt
      ? {
          lastRun: {
            state: state === "FAILED" ? ("failed" as const) : ("succeeded" as const),
            startedAt: startedAt.toISOString(),
            startedBy: scheduled
              ? ({ type: "daily" } as const)
              : login
                ? ({ type: "user", login } as const)
                : ({ type: "unknown" } as const),
          },
        }
      : {}),
  }))
}
