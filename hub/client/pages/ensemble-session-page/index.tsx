import { PrimerScope } from "@components/primer-scope"
import { EnsembleCanvas } from "@features/ensemble-canvas"
import type { EnsembleCanvasProps } from "@features/ensemble-canvas"

/** One Ensemble session, rendered with Primer React inside Hub's workspace chrome. */
export function EnsembleSessionPage(props: EnsembleCanvasProps) {
  return (
    <PrimerScope>
      <EnsembleCanvas {...props} />
    </PrimerScope>
  )
}
