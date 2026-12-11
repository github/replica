import { hashEnsembleContent } from "../hash-ensemble-content/index.ts"

/**
 * Returns the accepted proposals in creation order and one digest over their identities and
 * content. A version built from an older set of decisions has a different digest.
 */
export function readAcceptedBasis<
  Artifact extends { id: string; kind: string; status: string; contentHash: string },
>(artifacts: readonly Artifact[]) {
  const accepted = artifacts.filter(
    (artifact) => artifact.kind === "PROPOSAL" && artifact.status === "ACCEPTED",
  )
  const digest = hashEnsembleContent(
    accepted
      .map((artifact) => `${artifact.id}:${artifact.contentHash}`)
      .sort()
      .join("\n"),
  )
  return { accepted, digest }
}
