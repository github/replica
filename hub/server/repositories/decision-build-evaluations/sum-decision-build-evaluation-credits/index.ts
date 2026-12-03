import type { Prisma } from "../../../generated/prisma/client.ts"

export async function sumDecisionBuildEvaluationCredits(
  database: Pick<Prisma.TransactionClient, "$queryRaw">,
  repositoryId: string,
  since: Date,
) {
  // Prisma cannot sum credit quantities inside the runtime's JSON usage records.
  const [result] = await database.$queryRaw<{ credits: string }[]>`
    SELECT COALESCE(SUM((usage->>'quantity')::numeric), 0)::text AS credits
    FROM decision_build_evaluations AS evaluation
    CROSS JOIN LATERAL jsonb_array_elements(evaluation.usage_records) AS usage
    WHERE evaluation.repository_id = ${repositoryId}::uuid
      AND evaluation.created_at >= ${since}
      AND usage->>'unit' = 'credits'
  `
  return result!.credits
}
