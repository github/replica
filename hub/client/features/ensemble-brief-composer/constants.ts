import type { EnsembleBriefFormat, SpeechRecognitionLike } from "./types"

export const ensembleBriefFormats: EnsembleBriefFormat[] = [
  {
    id: "phone",
    label: "Phone app",
    description: "A single narrow column with touch-sized controls. 390 pixels wide.",
  },
  {
    id: "desktop",
    label: "Desktop web",
    description: "Uses the width: navigation, columns, tables. 1280 pixels wide.",
  },
  {
    id: "chat",
    label: "Agent chat",
    description: "A conversation with an agent: messages, confirmations, and handoffs.",
  },
]

/** Returns the browser's speech recognition constructor, or null where it is unavailable. */
export function readSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null
  const candidate = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike
    webkitSpeechRecognition?: new () => SpeechRecognitionLike
  }
  return candidate.SpeechRecognition ?? candidate.webkitSpeechRecognition ?? null
}
