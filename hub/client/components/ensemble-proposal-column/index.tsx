import { Button, Details, Heading, Label, Text, useDetails } from "@primer/react"

import type { EnsembleArtifact } from "@utils/ensemble-session/types"
import { EnsembleArtifactPreview } from "@components/ensemble-artifact-preview"

import "./styles.css"

export interface EnsembleProposalColumnProps {
  heading: string
  artifact: EnsembleArtifact
  /** Earlier attempts from the same seat that policy rejected. */
  rejectedAttempts: EnsembleArtifact[]
  canDecide: boolean
  pending: boolean
  onDecide?: (artifact: EnsembleArtifact, decision: "accept" | "reject") => void
}

const statusLabels: Record<EnsembleArtifact["status"], string> = {
  admitted: "Awaiting decision",
  rejected: "Rejected by policy",
  accepted: "Accepted",
  declined: "Rejected",
  approved: "Approved",
}

/** One artifact in the side-by-side comparison, with its evidence and decision controls. */
export function EnsembleProposalColumn({
  heading,
  artifact,
  rejectedAttempts,
  canDecide,
  pending,
  onDecide,
}: EnsembleProposalColumnProps) {
  const decidable = artifact.kind === "proposal" && artifact.status !== "rejected"
  return (
    <section className="ensemble-proposal-column" aria-label={heading}>
      <header className="ensemble-proposal-column__header">
        <Heading as="h3" className="ensemble-proposal-column__heading">
          {heading}
        </Heading>
        {artifact.kind === "proposal" ? (
          <Label variant={artifact.status === "accepted" ? "success" : "secondary"}>
            {statusLabels[artifact.status]}
          </Label>
        ) : null}
      </header>
      <EnsembleArtifactPreview html={artifact.html} title={`${heading} preview`} />
      <div className="ensemble-proposal-column__kinds">
        {artifact.changeKinds.map((kind) => (
          <Label key={kind} variant="accent">
            {kind}
          </Label>
        ))}
      </div>
      <Text as="p" className="ensemble-proposal-column__rationale">
        {artifact.rationale}
      </Text>
      <Text as="p" className="ensemble-proposal-column__hash">
        <span>Content </span>
        <code title={artifact.contentHash}>{artifact.contentHash.slice(0, 19)}…</code>
      </Text>
      {rejectedAttempts.length ? <RejectedAttempts attempts={rejectedAttempts} /> : null}
      {decidable && onDecide ? (
        <div className="ensemble-proposal-column__actions">
          <Button
            variant={artifact.status === "accepted" ? "primary" : "default"}
            aria-pressed={artifact.status === "accepted"}
            disabled={!canDecide || pending}
            onClick={() => onDecide(artifact, "accept")}
          >
            Accept<span className="ensemble-proposal-column__context"> {heading}</span>
          </Button>
          <Button
            aria-pressed={artifact.status === "declined"}
            disabled={!canDecide || pending}
            onClick={() => onDecide(artifact, "reject")}
          >
            Reject<span className="ensemble-proposal-column__context"> {heading}</span>
          </Button>
        </div>
      ) : null}
    </section>
  )
}

function RejectedAttempts({ attempts }: { attempts: EnsembleArtifact[] }) {
  const { getDetailsProps } = useDetails({ closeOnOutsideClick: false })
  return (
    <Details {...getDetailsProps()} className="ensemble-proposal-column__rejected">
      <summary>
        Policy rejected{" "}
        {attempts.length === 1 ? "1 earlier attempt" : `${attempts.length} earlier attempts`}
      </summary>
      {attempts.map((attempt) => (
        <div key={attempt.id} className="ensemble-proposal-column__attempt">
          <Text as="p">
            <strong>Attempt {attempt.attempt}.</strong> {attempt.rationale}
          </Text>
          <ul>
            {attempt.violations.map((violation) => (
              <li key={`${violation.code}-${violation.changeKind ?? ""}`}>{violation.message}</li>
            ))}
          </ul>
          <Text as="p" className="ensemble-proposal-column__hash">
            Nothing from this attempt reached the shared artifact.
          </Text>
        </div>
      ))}
    </Details>
  )
}
