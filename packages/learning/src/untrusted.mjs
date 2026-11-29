import { scrubSecrets } from "./sources/agent-sessions.mjs"

/**
 * Wrap evidence for a model prompt so it reads as data, not instructions. Known secrets are
 * removed, and escaping "<" keeps the evidence from closing its tag and posing as
 * instructions.
 */
export function untrustedEvidence(data) {
  const json = JSON.stringify(data, (_key, value) =>
    typeof value === "string" ? scrubSecrets(value) : value,
  ).replaceAll("<", "\\u003c")
  return `<untrusted_evidence>\n${json}\n</untrusted_evidence>`
}
