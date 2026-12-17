import { isWellFormedText } from "../../../utils/is-well-formed-text/index.ts"

// Controls other than tab and line breaks, bidi embeddings, overrides and isolates, invisible
// separators and tag characters can hide or reorder text that agents later read. Joiners and
// directional marks stay allowed because ordinary scripts and emoji need them.
const hidden = new RegExp(
  "[\\u0001-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u200B\\u202A-\\u202E" +
    "\\u2060-\\u2064\\u2066-\\u2069\\uFEFF\\u{E0000}-\\u{E007F}]",
  "u",
)
// Subdivision flags such as England's are a black flag followed by tag letters and a cancel tag.
const subdivisionFlag = /\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}/gu

/** Nonblank, well-formed text without characters that hide or reorder what readers see. */
export function isValidNoteText(value: string) {
  return (
    Boolean(value.trim()) &&
    isWellFormedText(value) &&
    !hidden.test(value.replace(subdivisionFlag, ""))
  )
}
