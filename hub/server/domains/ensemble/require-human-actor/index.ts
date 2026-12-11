import { EnsembleError } from "../errors.ts"
import type { EnsembleHumanActor } from "../human-actor-types.ts"

/**
 * Rejects anything but a signed-in person at runtime, in addition to the type check, so a caller
 * that forwards untyped input cannot present an agent as a human approver.
 */
export function requireHumanActor(actor: unknown): EnsembleHumanActor {
  if (
    typeof actor === "object" &&
    actor !== null &&
    (actor as { kind?: unknown }).kind === "human" &&
    typeof (actor as { userId?: unknown }).userId === "string" &&
    (actor as { userId: string }).userId.length > 0
  ) {
    return actor as EnsembleHumanActor
  }
  throw new EnsembleError("human_required", "Only a signed-in person can make this decision.")
}
