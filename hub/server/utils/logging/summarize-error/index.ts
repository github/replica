/**
 * Describes a failure without its message, which can repeat secrets or private input.
 * The stack keeps only its frames, since V8 starts it with the name and message.
 */
export function summarizeError(error: unknown) {
  if (!(error instanceof Error)) return { type: typeof error }
  const code = (error as { code?: unknown }).code
  const header = error.message ? `${error.name}: ${error.message}` : error.name
  const stack = typeof error.stack === "string" ? error.stack : ""
  return {
    name: error.name,
    ...(typeof code === "string" || typeof code === "number" ? { code } : {}),
    stack: stack.startsWith(`${header}\n`) ? stack.slice(header.length + 1) : "[OMITTED]",
  }
}
