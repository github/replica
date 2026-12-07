export const MAXIMUM_BRIEF_LENGTH = 12_000
export const MAXIMUM_DETAIL_LENGTH = 4_000
export const MAXIMUM_TEMPLATE_ID_LENGTH = 64
// Allow six-byte JSON escapes for accepted text, plus the bounded ID and request keys.
export const MAXIMUM_CREATION_REQUEST_BYTES = 160_000
export const DUPLICATE_REQUEST_WINDOW_MS = 10 * 60_000
