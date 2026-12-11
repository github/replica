export class EnsembleConfigurationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "EnsembleConfigurationError"
  }
}
