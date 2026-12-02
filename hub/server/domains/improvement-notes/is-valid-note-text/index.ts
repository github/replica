import { isWellFormedText } from "../../../utils/is-well-formed-text/index.ts"

// Controls other than tab and line breaks, bidi and zero-width formatting, and tag characters can
// hide or reorder text that agents later read. The emoji joiner (U+200D) stays allowed.
const hidden = new RegExp(
  "[\\u0001-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u061C\\u200B\\u200C\\u200E\\u200F" +
    "\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF\\u{E0000}-\\u{E007F}]",
  "u",
)

/** Nonblank, well-formed text without characters that hide or reorder what readers see. */
export function isValidNoteText(value: string) {
  return Boolean(value.trim()) && isWellFormedText(value) && !hidden.test(value)
}
