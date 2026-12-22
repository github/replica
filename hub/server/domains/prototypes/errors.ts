export class PrototypeMetadataError extends Error {
  readonly code: "invalid_input" | "not_found" | "not_signed_in"

  constructor(code: PrototypeMetadataError["code"], message: string) {
    super(message)
    this.name = "PrototypeMetadataError"
    this.code = code
  }
}

export class PrototypeDeletionError extends Error {
  readonly code:
    "not_found" | "not_signed_in" | "app_permission" | "rejected" | "unavailable" | "conflict"

  constructor(code: PrototypeDeletionError["code"], message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "PrototypeDeletionError"
    this.code = code
  }
}
