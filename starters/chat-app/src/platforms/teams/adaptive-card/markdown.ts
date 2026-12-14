const escapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"]/g, (character) => escapes[character])
}

/** Code, links, bold, then italic. The first match in the text wins, and its content is parsed again. */
const inlinePattern =
  /`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*(.+?)\*\*|__(.+?)__|\*([^*\s][^*]*?)\*|\b_([^_\s][^_]*?)_\b/

function formatInline(text: string): string {
  const match = inlinePattern.exec(text)
  if (!match) return escapeHtml(text)

  const [whole, code, label, url, bold, boldUnderscore, italic, italicUnderscore] = match
  const before = escapeHtml(text.slice(0, match.index))
  const after = formatInline(text.slice(match.index + whole.length))

  if (code !== undefined) return `${before}<code>${escapeHtml(code)}</code>${after}`
  if (label !== undefined) {
    const href = escapeHtml(url)
    return `${before}<a href="${href}" target="_blank" rel="noopener noreferrer">${formatInline(label)}</a>${after}`
  }
  const strong = bold ?? boldUnderscore
  if (strong !== undefined) return `${before}<strong>${formatInline(strong)}</strong>${after}`
  return `${before}<em>${formatInline(italic ?? italicUnderscore)}</em>${after}`
}

const bulletPattern = /^\s*[-*]\s+(.*)$/
const numberPattern = /^\s*\d+[.)]\s+(.*)$/

/**
 * Turns the Adaptive Card markdown subset into safe HTML: paragraphs, line breaks, bullet and
 * numbered lists, **bold**, _italic_, `code` and http(s) links. Everything else is escaped text.
 */
export function markdownToHtml(markdown: string): string {
  const html: string[] = []
  let paragraph: string[] = []
  let list: { tag: "ul" | "ol"; items: string[] } | undefined

  function flushParagraph() {
    if (paragraph.length) html.push(`<p>${paragraph.join("<br>")}</p>`)
    paragraph = []
  }

  function flushList() {
    if (list) {
      html.push(
        `<${list.tag}>${list.items.map((item) => `<li>${item}</li>`).join("")}</${list.tag}>`,
      )
    }
    list = undefined
  }

  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const bullet = bulletPattern.exec(line)
    const numbered = numberPattern.exec(line)
    const item = bullet ?? numbered

    if (item) {
      flushParagraph()
      const tag = bullet ? "ul" : "ol"
      if (list?.tag !== tag) {
        flushList()
        list = { tag, items: [] }
      }
      list.items.push(formatInline(item[1]))
    } else if (line.trim() === "") {
      flushParagraph()
      flushList()
    } else {
      flushList()
      paragraph.push(formatInline(line))
    }
  }

  flushParagraph()
  flushList()
  return html.join("")
}
