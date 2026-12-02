import type { ScopeSnapshot } from "../../prototype-controls-protocol"
import { nonDefaultValues } from "../non-default-values"

export function savedValues(scope: ScopeSnapshot): Record<string, unknown> {
  return { ...nonDefaultValues(scope), ...scope.appOwned?.overrides }
}
