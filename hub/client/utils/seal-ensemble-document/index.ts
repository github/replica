const policy =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'"

/**
 * Puts a content security policy first in an artifact's <head>, so the policy applies before any
 * of the artifact's own markup. Documents without a <head> get one.
 */
export function sealEnsembleDocument(html: string) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}">`
  const head = /<head(\s[^>]*)?>/i.exec(html)
  if (head) {
    const end = head.index + head[0].length
    return `${html.slice(0, end)}${meta}${html.slice(end)}`
  }
  return `<!doctype html><html><head>${meta}</head><body>${html}</body></html>`
}
