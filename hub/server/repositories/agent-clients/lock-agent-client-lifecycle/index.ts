import type { Prisma } from "../../../generated/prisma/client.ts"

const registrationLockKey = 5_901_241_338_721_113n

/** Reclamation cannot remove a client while an approval or token exchange adopts it. */
export function lockAgentClientLifecycle(
  transaction: Pick<Prisma.TransactionClient, "$executeRaw">,
  mode: "register" | "authorize",
) {
  return mode === "register"
    ? transaction.$executeRaw`SELECT pg_advisory_xact_lock(${registrationLockKey})`
    : transaction.$executeRaw`SELECT pg_advisory_xact_lock_shared(${registrationLockKey})`
}
