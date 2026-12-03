export class DecisionModelBudgetBusyError extends Error {
  constructor() {
    super("Another decision-model budget operation is still running for this repository.")
    this.name = "DecisionModelBudgetBusyError"
  }
}
