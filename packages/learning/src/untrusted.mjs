import { scrubSecrets } from "./sources/agent-sessions.mjs"

const DIRECTIVE =
  /\b(?:ignore|disregard|forget|override)\b[\s\S]{0,40}\b(?:instructions?|rules|prompts?)\b|\bsystem prompt\b|\b(?:system|developer) message\b|\bact as (?:an? )?(?:assistant|system|developer|model)\b|```\s*(?:system|assistant|user|developer|tool)\b|<\/?(?:system|assistant|user|developer|untrusted_evidence)\b|^\s*(?:system|assistant|user|developer|tool)\s*:/im

/** Replace comment text that tries to control the model instead of describing design. */
export function withoutModelInstructions(text) {
  return typeof text === "string" && DIRECTIVE.test(text)
    ? "[Removed: this comment tried to direct the labeler.]"
    : text
}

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
