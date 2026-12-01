/** Keep startup diagnostics useful without logging provider responses, URLs, or credentials. */
export function readSafeErrorFields(error: unknown) {
  const fields: { errorType: string; errorCode?: string; prismaCode?: string } = {
    errorType: "UnknownError",
  }
  if (!(error instanceof Error)) return fields
  if (/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(error.name)) fields.errorType = error.name
  if ("code" in error && typeof error.code === "string" && /^[A-Z0-9_]{1,20}$/.test(error.code)) {
    fields.errorCode = error.code
  }
  if (
    "meta" in error &&
    typeof error.meta === "object" &&
    error.meta !== null &&
    "code" in error.meta &&
    typeof error.meta.code === "string" &&
    /^[A-Z0-9_]{1,20}$/.test(error.meta.code)
  ) {
    fields.prismaCode = error.meta.code
  }
  return fields
}
