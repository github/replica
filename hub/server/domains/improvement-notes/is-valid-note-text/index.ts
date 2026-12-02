const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

/** Nonblank text PostgreSQL can store: well-formed, without NUL characters. */
export function isValidNoteText(value: string) {
  return Boolean(value.trim()) && !loneSurrogate.test(value) && !value.includes("\0")
}
