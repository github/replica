import { PREVIEW_BRIDGE_PATH } from "./constants.ts"

// An optional UTF-8 byte order mark, then leading whitespace, comments, processing instructions
// and the doctype come before any element. Matching runs on a single-byte decoding, which maps
// each byte to one character, so the match length is also a byte offset.
const documentPrologue =
  /^(?:\xEF\xBB\xBF)?(?:[\t\n\f\r ]|<!--[\s\S]*?-->|<\?[^>]*>|<!doctype[^>]*>)*/i

/**
 * Inserts the bridge before the document's first element. The parser places it in the head, and no
 * later `</head>` text inside a comment, script or attribute can move it. The document's other
 * bytes are copied unchanged.
 */
export function injectPreviewBridge(html: Uint8Array, mount?: string | null): Uint8Array {
  const mountAttribute = mount === undefined ? "" : ` data-replica-preview-mount="${mount ?? ""}"`
  const script = new TextEncoder().encode(
    `<script src="${PREVIEW_BRIDGE_PATH}"${mountAttribute}></script>`,
  )
  const prologue = documentPrologue.exec(new TextDecoder("latin1").decode(html))?.[0].length ?? 0
  const output = new Uint8Array(html.byteLength + script.byteLength)
  output.set(html.subarray(0, prologue))
  output.set(script, prologue)
  output.set(html.subarray(prologue), prologue + script.byteLength)
  return output
}
