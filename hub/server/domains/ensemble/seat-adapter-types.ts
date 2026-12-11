import type { EnsembleDocumentEdit, EnsembleViolation } from "./types.ts"

/**
 * The public boundary between Hub and whatever occupies the agent seats.
 *
 * Hub owns policy, state, and approval. An adapter only produces candidate work; everything it
 * returns is validated before admission and is never treated as authorization. Private
 * orchestration services implement this boundary outside the public repository.
 */
export interface EnsembleSeatAdapter {
  /** Labels everything this adapter produces, so scripted demonstrations are never shown as live. */
  readonly origin: "SCRIPTED" | "REMOTE"
  frameBrief(input: EnsembleSeatTask): Promise<{ acceptanceCriteria: string[]; rationale: string }>
  createBaseline(input: EnsembleSeatTask): Promise<{ html: string; rationale: string }>
  proposeChange(
    input: EnsembleSeatTask & {
      seat: "loom" | "echo"
      baselineHtml: string
      /** Present on the single corrective attempt after a policy rejection. */
      correction?: { violations: EnsembleViolation[] }
    },
  ): Promise<{ edits: EnsembleDocumentEdit[]; rationale: string }>
}

export interface EnsembleSeatTask {
  title: string
  brief: string
  acceptanceCriteria: string[]
  /** Approved guidance the seats should follow. */
  guidance: string[]
}
