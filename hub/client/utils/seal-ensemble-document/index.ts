import { parse, parseFragment, serialize } from "parse5"

const policy =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'"

/**
 * Puts a content security policy first in an artifact's <head>, so the policy applies before any
 * of the artifact's own markup. Documents without a <head> get one.
 */
export function sealEnsembleDocument(html: string) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}">`
  const document = parse(html, { scriptingEnabled: false })
  const root = document.childNodes.find((node) => node.nodeName === "html")
  if (!root || !("childNodes" in root)) throw new Error("Missing preview root")
  const head = root.childNodes.find((node) => node.nodeName === "head")
  if (!head || !("childNodes" in head)) throw new Error("Missing preview head")
  const fragment = parseFragment(meta)
  for (const node of fragment.childNodes) node.parentNode = head
  head.childNodes.unshift(...fragment.childNodes)
  return serialize(document)
}
