const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

/** Whether PostgreSQL can store the text: well-formed UTF-16 without NUL characters. */
export function isWellFormedText(value: string) {
  return !loneSurrogate.test(value) && !value.includes("\0")
}
