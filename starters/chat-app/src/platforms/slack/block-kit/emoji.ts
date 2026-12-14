const emojiFonts = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'

/**
 * Block Kit draws `:shortcodes:` as images. Its default source is a third-party CDN, so this
 * draws each emoji from the viewer's own emoji font and hands the result over as a data URI.
 */
export function emojiImageUrl(unified: string): string {
  const codePoints = unified.split("-").map((part) => Number.parseInt(part, 16))
  if (!codePoints.length || codePoints.some((point) => !(point >= 0 && point <= 0x10ffff)))
    return ""

  const glyph = String.fromCodePoint(...codePoints)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
    `<text x="32" y="50" font-size="48" text-anchor="middle" font-family='${emojiFonts}'>${glyph}</text>` +
    `</svg>`

  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}
