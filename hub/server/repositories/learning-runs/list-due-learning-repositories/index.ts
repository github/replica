import { Prisma } from "../../../generated/prisma/client.ts"

export function listDueLearningRepositories(
  database: Pick<Prisma.TransactionClient, "$queryRaw">,
  input: {
    requireGitHubId: boolean
    hubReviewCommentConsentEnabled?: boolean
    limit?: number
  },
) {
  const limit = input.limit ?? 2_000
  return database.$queryRaw<Array<{ id: string; reviewCommentsDue: boolean }>>(Prisma.sql`
    WITH latest_runs AS (
      SELECT DISTINCT ON (repository_id)
        repository_id,
        created_at,
        comments_remaining,
        suggestions_remaining
      FROM learning_runs
      ORDER BY repository_id, created_at DESC, number DESC
    ),
    latest_review_runs AS (
      SELECT DISTINCT ON (repository_id)
        repository_id,
        comments_remaining,
        suggestions_remaining
      FROM learning_runs
      WHERE review_comments_due = true
      ORDER BY repository_id, created_at DESC, number DESC
    ),
    latest_successes AS (
      SELECT DISTINCT ON (repository_id)
        repository_id,
        created_at,
        review_activity_snapshot,
        comments_remaining,
        suggestions_remaining
      FROM learning_runs
      WHERE state = 'SUCCEEDED'
        AND review_comments_due = true
      ORDER BY repository_id, finished_at DESC, number DESC
    ),
    latest_any_successes AS (
      SELECT DISTINCT ON (repository_id)
        repository_id,
        created_at,
        comments_remaining,
        suggestions_remaining
      FROM learning_runs
      WHERE state = 'SUCCEEDED'
      ORDER BY repository_id, finished_at DESC, number DESC
    ),
    latest_automatic_runs AS (
      SELECT DISTINCT ON (repository_id)
        repository_id,
        created_at,
        number,
        state,
        failure_code
      FROM learning_runs
      WHERE scheduled = true
        AND review_comments_due = true
      ORDER BY repository_id, created_at DESC, number DESC
    ),
    latest_explicit_runs AS (
      SELECT DISTINCT ON (repository_id)
        repository_id,
        created_at,
        number
      FROM learning_runs
      WHERE scheduled = false
        AND requested_by_membership_id IS NOT NULL
      ORDER BY repository_id, created_at DESC, number DESC
    ),
    due_sources AS (
      SELECT
        repositories.id,
        latest_runs.created_at AS last_run_at,
        (
          NOT COALESCE(settings.review_comments_turned_off, false)
          AND (
            COALESCE(latest_review_runs.comments_remaining, 0) > 0
            OR COALESCE(latest_review_runs.suggestions_remaining, 0) > 0
            OR COALESCE(latest_successes.comments_remaining, 0) > 0
            OR COALESCE(latest_successes.suggestions_remaining, 0) > 0
            OR (
              review_activity.snapshot IS NOT NULL
              AND review_activity.snapshot IS DISTINCT FROM latest_successes.review_activity_snapshot
            )
          )
        ) AS review_comments_due,
        (
          settings.note_grant_id IS NOT NULL
          AND settings.notes_received_at IS NOT NULL
          AND (
            latest_any_successes.repository_id IS NULL
            OR settings.notes_received_at > latest_any_successes.created_at
            OR latest_any_successes.comments_remaining > 0
            OR latest_any_successes.suggestions_remaining > 0
            OR latest_runs.comments_remaining > 0
            OR latest_runs.suggestions_remaining > 0
          )
        ) AS notes_due,
        (
          NOT (
            (${input.hubReviewCommentConsentEnabled ?? false} = true
              AND copilot.review_comment_consent_at IS NOT NULL)
            OR settings.review_comment_grant_id IS NOT NULL
          )
        ) AS review_comment_consent_missing,
        (
          latest_automatic_runs.repository_id IS NOT NULL
          AND latest_automatic_runs.state = 'FAILED'
          AND latest_automatic_runs.failure_code IN ('grant_required', 'grant_inactive')
          AND (
            latest_explicit_runs.number IS NULL
            OR (latest_explicit_runs.created_at, latest_explicit_runs.number)
              < (latest_automatic_runs.created_at, latest_automatic_runs.number)
          )
          AND (
            ${input.hubReviewCommentConsentEnabled ?? false} = false
            OR copilot.review_comment_consent_at IS NULL
            OR copilot.review_comment_consent_at <= latest_automatic_runs.created_at
          )
          AND COALESCE(settings.review_comments_turned_off, false) = false
        ) AS review_comment_consent_blocked
      FROM repositories
      LEFT JOIN latest_runs
        ON latest_runs.repository_id = repositories.id
      LEFT JOIN latest_review_runs
        ON latest_review_runs.repository_id = repositories.id
      LEFT JOIN latest_successes
        ON latest_successes.repository_id = repositories.id
      LEFT JOIN latest_any_successes
        ON latest_any_successes.repository_id = repositories.id
      LEFT JOIN latest_automatic_runs
        ON latest_automatic_runs.repository_id = repositories.id
      LEFT JOIN latest_explicit_runs
        ON latest_explicit_runs.repository_id = repositories.id
      LEFT JOIN repository_learning_settings settings
        ON settings.repository_id = repositories.id
      LEFT JOIN copilot_connections copilot
        ON copilot.key = 'global'
      LEFT JOIN LATERAL (
        SELECT jsonb_object_agg(id::text, activity_version) AS snapshot
        FROM review_threads
        WHERE review_threads.repository_id = repositories.id
      ) review_activity ON true
    )
    SELECT repositories.id,
      (
        due_sources.review_comments_due
        AND NOT (
          due_sources.notes_due
          AND (
            due_sources.review_comment_consent_missing
            OR due_sources.review_comment_consent_blocked
          )
        )
      ) AS "reviewCommentsDue"
    FROM repositories
    JOIN due_sources ON due_sources.id = repositories.id
    WHERE repositories.removed_at IS NULL
      AND (${input.requireGitHubId} = false OR repositories.github_repository_id > 0)
      AND NOT EXISTS (
        SELECT 1
        FROM learning_runs active_runs
        WHERE active_runs.repository_id = repositories.id
          AND active_runs.state IN ('QUEUED', 'RUNNING')
      )
      AND (
        due_sources.review_comments_due
        OR due_sources.notes_due
      )
      AND NOT (
        due_sources.review_comment_consent_blocked
        AND NOT due_sources.notes_due
      )
    ORDER BY due_sources.last_run_at ASC NULLS FIRST, repositories.id ASC
    LIMIT ${limit}
  `)
}
