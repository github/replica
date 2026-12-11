import { EnsembleConfigurationError } from "./errors.ts"

/** Reads REPLICA_ENSEMBLE_ENABLED. Ensemble is off unless the value is exactly "true". */
export function readEnsembleEnabled(value: string | undefined) {
  if (value === undefined || value === "" || value === "false") return false
  if (value === "true") return true
  throw new EnsembleConfigurationError("REPLICA_ENSEMBLE_ENABLED must be true or false.")
}
