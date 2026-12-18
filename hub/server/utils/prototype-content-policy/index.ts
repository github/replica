/** Blocks active content on reader responses that are not prototype files. */
export const readerContentPolicy =
  "default-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"

/**
 * The content security policy for prototype files served by the private and public readers.
 * Prototypes may compile WebAssembly, which does not allow JavaScript eval, and may fetch or start
 * workers from inlined `data:` and `blob:` URLs, which never reach the network. Service workers
 * stay blocked because they cannot start from `blob:` URLs.
 */
export function prototypeContentPolicy(frameAncestors = "'none'") {
  return [
    "default-src 'none'",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "connect-src 'self' data: blob:",
    "worker-src blob:",
    `frame-ancestors ${frameAncestors}`,
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ")
}
