export const guidanceLimitMessage = "Use 4,000 characters or fewer for guidance."

/** Solo's JSON schema counts Unicode characters, not JavaScript UTF-16 code units. */
export function fitsLearningGuidanceLimit(value: string) {
  return Array.from(value).length <= 4000
}
