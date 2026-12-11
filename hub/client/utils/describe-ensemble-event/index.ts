import type { EnsembleSession } from "@utils/ensemble-session/types"

type EnsembleEvent = EnsembleSession["events"][number]

const seatNames: Record<string, string> = {
  product: "Product",
  forge: "Forge",
  loom: "Loom",
  echo: "Echo",
}

/** Describes one recorded event in plain language. Unknown event types are named as recorded. */
export function describeEnsembleEvent(event: EnsembleEvent) {
  const seat = event.seat ? seatNames[event.seat] : "Ensemble"
  const detail = event.detail
  switch (event.type) {
    case "session.created":
      return "Brief created."
    case "brief.framed":
      return `${seat} framed ${Array.isArray(detail.acceptanceCriteria) ? detail.acceptanceCriteria.length : 0} acceptance criteria.`
    case "artifact.admitted":
      return detail.kind === "BASELINE"
        ? `${seat} created the baseline.`
        : `${seat} proposal admitted (attempt ${String(detail.attempt)}).`
    case "policy.rejected":
      return `Policy rejected ${seat} attempt ${String(detail.attempt)}: ${Array.isArray(detail.violations) ? detail.violations.join(", ") : "violation"}.`
    case "seat.failed":
      return `${seat} did not complete: ${typeof detail.message === "string" ? detail.message : "no response"}.`
    case "round.completed":
      return "Round complete. Proposals are ready for review."
    case "decision.recorded":
      return `${detail.decision === "ACCEPT" ? "Accepted" : "Rejected"} the ${seat} proposal.`
    case "version.merged":
      return `Merged ${Array.isArray(detail.proposals) ? detail.proposals.length : 0} accepted proposals into a candidate version.`
    case "version.approved":
      return "Version approved."
    default:
      return event.type
  }
}
