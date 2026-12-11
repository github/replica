import { ensembleChangeKinds } from "../constants.ts"
import type { EnsembleDocumentFacets } from "../read-document-facets/types.ts"
import type { EnsembleChangeKind } from "../types.ts"

/**
 * Lists the change kinds that differ between two parsed documents, in a fixed order.
 *
 * While the element tree is unchanged, entries are compared with the element they belong to, so
 * moving text or a class between elements is detected. Once the tree itself changes, element
 * paths shift; other kinds are then compared in document order only, so adding a wrapper element
 * reports a structure change without also reporting every later sentence as rewritten.
 */
export function classifyDocumentChanges(
  before: EnsembleDocumentFacets,
  after: EnsembleDocumentFacets,
): EnsembleChangeKind[] {
  const structureChanged = !sameEntries(before.structure, after.structure)
  return ensembleChangeKinds.filter((kind) => {
    if (kind === "structure") return structureChanged
    return structureChanged
      ? !sameEntries(before[kind].map(withoutPath), after[kind].map(withoutPath))
      : !sameEntries(before[kind], after[kind])
  })
}

function withoutPath(entry: string) {
  return entry.slice(entry.indexOf("|") + 1)
}

function sameEntries(left: string[], right: string[]) {
  return left.length === right.length && left.every((entry, index) => entry === right[index])
}
