export class LearningExecutionBusyError extends Error {
  constructor(options?: ErrorOptions) {
    super("Another learning operation is still running.", options)
    this.name = "LearningExecutionBusyError"
  }
}
