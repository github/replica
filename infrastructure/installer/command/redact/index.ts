// URL query parameters that never carry credentials, kept so failures stay classifiable.
const safeParameters = new Set(["api-version", "comp", "restype", "timeout", "prefix", "include"])

// Removes credentials from command error output before it is saved: tokens, keys, signed URL parameters,
// passwords in URLs and settings, and long random strings. Resource names and error text are kept.
export function redact(text: string): string {
  return (
    text
      .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, "[redacted token]")
      .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, "$1 [redacted]")
      .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:"]+:[^\s/@"]+@/gi, "$1[redacted]@")
      .replace(/([?&])([\w.-]+)=([^&\s"'#]*)/g, (match, separator: string, name: string) =>
        safeParameters.has(name.toLowerCase()) ? match : `${separator}${name}=[redacted]`,
      )
      .replace(
        /\b((?:[\w-]*(?:password|passwd|secret|token|api[-_]?key|account[-_]?key|shared[-_]?access[-_]?(?:key|signature)|credential)[\w-]*)["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;"'}&]+)/gi,
        "$1[redacted]",
      )
      // Long hexadecimal keys, except image digests, which identify what was built.
      .replace(/(?<!sha256:)\b[a-f0-9]{32,}\b/g, "[redacted]")
      .replace(
        /\b(?=[A-Za-z0-9+/_-]*[A-Z])(?=[A-Za-z0-9+/_-]*[a-z])(?=[A-Za-z0-9+/_-]*\d)[A-Za-z0-9+/_-]{32,}={0,2}/g,
        "[redacted]",
      )
  )
}
