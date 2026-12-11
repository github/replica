/** The four Ensemble seats. A person, an agent, or both can occupy a seat. */
export type EnsembleSeatId = "product" | "forge" | "loom" | "echo"

/**
 * The kinds of change a single-document artifact can contain.
 *
 * - structure: elements, their order, and attributes that are not listed below.
 * - presentation: `<style>` contents and `class` and `style` attributes.
 * - content: visible text and the copy attributes alt, title, placeholder, and aria labels.
 * - behavior: `<script>` contents and `on*` event-handler attributes.
 */
export type EnsembleChangeKind = "structure" | "presentation" | "content" | "behavior"

export interface EnsembleSeatContract {
  id: EnsembleSeatId
  version: string
  name: string
  role: "product" | "engineering" | "design" | "experience"
  responsibility: string
  capabilities: string[]
  /** Change kinds this seat may make directly. An empty list means proposals are refused. */
  mutationScope: EnsembleChangeKind[]
  /** Who may promote this seat's work. Seat output is never treated as an approval. */
  approvalPolicy: "human"
  /** Corrective attempts allowed after a policy rejection. */
  correctionBudget: number
}

export interface EnsembleDocumentEdit {
  /** Text that must occur exactly once in the document being edited. */
  find: string
  replace: string
}

export interface EnsembleViolation {
  code:
    | "seat_cannot_propose"
    | "change_outside_scope"
    | "no_change"
    | "edit_not_found"
    | "edit_ambiguous"
    | "document_unparseable"
    | "document_too_large"
    | "document_missing_landmarks"
    | "document_external_reference"
    | "document_forbidden_element"
  message: string
  changeKind?: EnsembleChangeKind
}

export type EnsembleValidation =
  | { admitted: true; html: string; changeKinds: EnsembleChangeKind[] }
  | { admitted: false; violations: EnsembleViolation[]; changeKinds: EnsembleChangeKind[] }
