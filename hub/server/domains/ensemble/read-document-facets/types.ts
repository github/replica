export interface EnsembleDocumentTag {
  name: string
  attributes: [string, string][]
  /** False for elements the parser inserted, such as an omitted <body>. */
  explicit: boolean
}

export interface EnsembleDocumentFacets {
  structure: string[]
  presentation: string[]
  content: string[]
  behavior: string[]
  /** Opening tags in document order, for safety checks. */
  tags: EnsembleDocumentTag[]
  /** `<style>` element bodies, for safety checks. */
  styleSheets: string[]
}

export type ReadDocumentFacetsResult =
  { ok: true; facets: EnsembleDocumentFacets } | { ok: false; message: string }
