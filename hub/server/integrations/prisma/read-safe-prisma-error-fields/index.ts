export function readSafePrismaErrorFields(error: unknown) {
  if (!(error instanceof Error) || !("meta" in error)) return {}
  const { meta } = error
  if (typeof meta !== "object" || meta === null) return {}
  if ("code" in meta && typeof meta.code === "string" && /^[A-Z0-9_]{1,64}$/.test(meta.code)) {
    return { prismaCode: meta.code }
  }
  if (
    "driverAdapterError" in meta &&
    typeof meta.driverAdapterError === "object" &&
    meta.driverAdapterError !== null &&
    "cause" in meta.driverAdapterError &&
    typeof meta.driverAdapterError.cause === "object" &&
    meta.driverAdapterError.cause !== null &&
    "originalCode" in meta.driverAdapterError.cause &&
    typeof meta.driverAdapterError.cause.originalCode === "string" &&
    /^[A-Z0-9_]{1,64}$/.test(meta.driverAdapterError.cause.originalCode)
  ) {
    return { prismaCode: meta.driverAdapterError.cause.originalCode }
  }
  return {}
}
