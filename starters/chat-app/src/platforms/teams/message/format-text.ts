export interface TextSegment {
  kind: "text" | "bold" | "code" | "mention"
  value: string
}

const pattern = /\*\*(.+?)\*\*|`([^`]+)`|<at>(.+?)<\/at>/g

/** Splits message text into plain text, **bold**, `code` and `<at>mention</at>` segments. */
export function parseMessageText(text: string): TextSegment[] {
  const segments: TextSegment[] = []
  let cursor = 0

  for (const match of text.matchAll(pattern)) {
    if (match.index > cursor)
      segments.push({ kind: "text", value: text.slice(cursor, match.index) })
    const [, bold, code, mention] = match
    if (bold !== undefined) segments.push({ kind: "bold", value: bold })
    else if (code !== undefined) segments.push({ kind: "code", value: code })
    else segments.push({ kind: "mention", value: mention })
    cursor = match.index + match[0].length
  }

  if (cursor < text.length) segments.push({ kind: "text", value: text.slice(cursor) })
  return segments
}
