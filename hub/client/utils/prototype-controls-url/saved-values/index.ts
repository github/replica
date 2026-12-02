import type { ScopeSnapshot } from "../../prototype-controls-protocol"
import { excludeAppOwnedValues } from "../exclude-app-owned-values"
import { nonDefaultValues } from "../non-default-values"

export function savedValues(scope: ScopeSnapshot): Record<string, unknown> {
  const { declaration } = scope
  const values = { [declaration.scope]: nonDefaultValues(scope) }
  return excludeAppOwnedValues(values, [declaration])[declaration.scope]!
}
