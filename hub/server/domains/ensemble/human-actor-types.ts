/**
 * A signed-in person acting through a Hub session. Seat adapters and agent connections never
 * produce this type, so they cannot reach decision or approval operations.
 */
export interface EnsembleHumanActor {
  kind: "human"
  userId: string
}
