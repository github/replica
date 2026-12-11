import { applyDocumentEdits } from "../apply-document-edits/index.ts"
import { auditEnsembleDocument } from "../audit-ensemble-document/index.ts"
import { classifyDocumentChanges } from "../classify-document-changes/index.ts"
import { ensembleSeatContracts } from "../constants.ts"
import type {
  EnsembleDocumentEdit,
  EnsembleSeatId,
  EnsembleValidation,
  EnsembleViolation,
} from "../types.ts"

/**
 * Decides, outside any model, whether a seat may make the proposed edits to an admitted baseline.
 * The result is deterministic: the same seat, baseline, and edits always produce the same answer.
 */
export function validateSeatProposal(input: {
  seat: EnsembleSeatId
  baselineHtml: string
  edits: readonly EnsembleDocumentEdit[]
}): EnsembleValidation {
  const contract = ensembleSeatContracts[input.seat]
  if (contract.mutationScope.length === 0) {
    return rejected([
      {
        code: "seat_cannot_propose",
        message: `${contract.name} shapes the brief and reviews fit; it does not change artifacts.`,
      },
    ])
  }

  const baseline = auditEnsembleDocument(input.baselineHtml)
  if (!baseline.ok) return rejected(baseline.violations)

  const applied = applyDocumentEdits(input.baselineHtml, input.edits)
  if (!applied.ok) return rejected([applied.violation])

  const candidate = auditEnsembleDocument(applied.html)
  if (!candidate.ok) return rejected(candidate.violations)

  const changeKinds = classifyDocumentChanges(baseline.facets, candidate.facets)
  if (changeKinds.length === 0) {
    return rejected([{ code: "no_change", message: "The edits do not change the artifact." }])
  }

  const outside = changeKinds.filter((kind) => !contract.mutationScope.includes(kind))
  if (outside.length) {
    return rejected(
      outside.map((kind) => ({
        code: "change_outside_scope",
        changeKind: kind,
        message: `${contract.name} may not make ${kind} changes. Request them from ${
          kind === "content" ? "Echo" : "Forge"
        }.`,
      })),
      changeKinds,
    )
  }
  return { admitted: true, html: applied.html, changeKinds }
}

function rejected(
  violations: EnsembleViolation[],
  changeKinds: EnsembleValidation["changeKinds"] = [],
): EnsembleValidation {
  return { admitted: false, violations, changeKinds }
}
