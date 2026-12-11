import type { EnsembleSeatId, EnsembleSession } from "@utils/ensemble-session/types"

/** Summarizes what each seat has done, using only recorded artifacts and events. */
export function readEnsembleSeatStatus(session: EnsembleSession): Record<EnsembleSeatId, string> {
  const framed = session.events.some((event) => event.type === "brief.framed")
  const failed = new Set(
    session.events.filter((event) => event.type === "seat.failed").map((event) => event.seat),
  )
  function describeProposal(seat: EnsembleSeatId) {
    if (failed.has(seat)) return "Did not complete. See the timeline."
    const attempts = session.artifacts.filter(
      (artifact) => artifact.kind === "proposal" && artifact.seat === seat,
    )
    const latest = attempts.at(-1)
    if (!latest) return "No proposal."
    const corrections = attempts.filter((attempt) => attempt.status === "rejected").length
    const prefix =
      latest.status === "rejected"
        ? "Rejected by policy"
        : latest.status === "accepted"
          ? "Proposal accepted"
          : latest.status === "declined"
            ? "Proposal rejected"
            : "Proposal awaiting decision"
    return corrections && latest.status !== "rejected"
      ? `${prefix} after ${corrections} policy correction${corrections === 1 ? "" : "s"}.`
      : `${prefix}.`
  }
  return {
    product: failed.has("product")
      ? "Did not complete. See the timeline."
      : framed
        ? `Framed ${session.acceptanceCriteria.length} acceptance criteria.`
        : "Not started.",
    forge: session.artifacts.some((artifact) => artifact.kind === "baseline")
      ? "Built the baseline."
      : failed.has("forge")
        ? "Did not complete. See the timeline."
        : "No baseline.",
    loom: describeProposal("loom"),
    echo: describeProposal("echo"),
  }
}
