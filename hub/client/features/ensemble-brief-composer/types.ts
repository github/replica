export type EnsembleBriefFormatId = "phone" | "desktop" | "chat"

export interface EnsembleBriefFormat {
  id: EnsembleBriefFormatId
  label: string
  description: string
}

/** The subset of the Web Speech API the composer uses. */
export interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onend: (() => void) | null
  onerror: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

export interface EnsembleBriefSuggestion {
  label: string
  brief: string
}
