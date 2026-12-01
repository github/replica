import { PREVIEW_BRIDGE_PATH } from "./constants.ts"

// Leading whitespace, comments, processing instructions and the doctype come before any element.
const documentPrologue = /^(?:\s|<!--[\s\S]*?-->|<\?[^>]*>|<!doctype[^>]*>)*/i

/**
 * Inserts the bridge before the document's first element. The parser places it in the head, and no
 * later `</head>` text inside a comment, script or attribute can move it.
 */
export function injectPreviewBridge(html: Uint8Array, mount?: string | null): Uint8Array {
  const source = new TextDecoder().decode(html)
  const mountAttribute = mount === undefined ? "" : ` data-replica-preview-mount="${mount ?? ""}"`
  const script = `<script src="${PREVIEW_BRIDGE_PATH}"${mountAttribute}></script>`
  const prologue = documentPrologue.exec(source)?.[0].length ?? 0
  return new TextEncoder().encode(`${source.slice(0, prologue)}${script}${source.slice(prologue)}`)
}
