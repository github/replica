import { createHash } from "node:crypto"

/** Returns the `sha256:<hex>` digest that approvals and decisions bind to. */
export function hashEnsembleContent(content: string): string {
  return `sha256:${createHash("sha256").update(content, "utf8").digest("hex")}`
}
