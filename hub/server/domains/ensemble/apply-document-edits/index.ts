import type { EnsembleDocumentEdit, EnsembleViolation } from "../types.ts"

export type ApplyDocumentEditsResult =
  { ok: true; html: string } | { ok: false; violation: EnsembleViolation }

/**
 * Applies exact find-and-replace edits in order. Each `find` must occur exactly once in the
 * document as it stands when that edit runs, so an edit can never land somewhere unintended.
 */
export function applyDocumentEdits(
  html: string,
  edits: readonly EnsembleDocumentEdit[],
): ApplyDocumentEditsResult {
  let current = html
  for (const [index, edit] of edits.entries()) {
    const first = edit.find ? current.indexOf(edit.find) : -1
    if (first === -1) {
      return {
        ok: false,
        violation: {
          code: "edit_not_found",
          message: `Edit ${index + 1} does not match the document.`,
        },
      }
    }
    if (current.indexOf(edit.find, first + 1) !== -1) {
      return {
        ok: false,
        violation: {
          code: "edit_ambiguous",
          message: `Edit ${index + 1} matches more than one place in the document.`,
        },
      }
    }
    current = current.slice(0, first) + edit.replace + current.slice(first + edit.find.length)
  }
  return { ok: true, html: current }
}
