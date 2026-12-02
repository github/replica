export function readSafePrismaErrorFields(error: unknown) {
  if (
    error instanceof Error &&
    "meta" in error &&
    typeof error.meta === "object" &&
    error.meta !== null &&
    "code" in error.meta &&
    typeof error.meta.code === "string" &&
    /^[A-Z0-9_]{1,20}$/.test(error.meta.code)
  ) {
    return { prismaCode: error.meta.code }
  }
  return {}
}
