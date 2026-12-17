function skipWhitespace(source: string, start: number) {
  let index = start
  while (/\s/u.test(source[index] ?? "")) index += 1
  return index
}

function valueEnd(source: string, start: number) {
  const stack: string[] = []
  let inString = false
  let escaped = false
  let lastSignificant = start - 1

  for (let index = start; index < source.length; index += 1) {
    const character = source[index]!
    if (inString) {
      if (escaped) escaped = false
      else if (character === "\\") escaped = true
      else if (character === '"') inString = false
      lastSignificant = index
      if (!inString && stack.length === 0) return index + 1
      continue
    }

    if (stack.length === 0 && (character === "," || character === "}" || character === "]"))
      return lastSignificant + 1
    if (character === '"') {
      inString = true
      lastSignificant = index
    } else if (character === "{" || character === "[") {
      stack.push(character === "{" ? "}" : "]")
      lastSignificant = index
    } else if (character === "}" || character === "]") {
      if (stack.pop() !== character) throw new SyntaxError("Invalid JSON configuration.")
      lastSignificant = index
      if (stack.length === 0) return index + 1
    } else if (!/\s/u.test(character)) {
      lastSignificant = index
    }
  }
  if (inString || stack.length) throw new SyntaxError("Invalid JSON configuration.")
  return lastSignificant + 1
}

function propertyValue(source: string, objectStart: number, property: string) {
  if (source[objectStart] !== "{") throw new SyntaxError("Invalid JSON configuration.")
  const objectEnd = valueEnd(source, objectStart)
  let cursor = skipWhitespace(source, objectStart + 1)
  let result: { start: number; end: number } | null = null

  while (cursor < objectEnd - 1 && source[cursor] !== "}") {
    if (source[cursor] !== '"') throw new SyntaxError("Invalid JSON configuration.")
    const keyEnd = valueEnd(source, cursor)
    const key = JSON.parse(source.slice(cursor, keyEnd)) as unknown
    cursor = skipWhitespace(source, keyEnd)
    if (source[cursor] !== ":") throw new SyntaxError("Invalid JSON configuration.")
    const start = skipWhitespace(source, cursor + 1)
    const end = valueEnd(source, start)
    if (key === property) result = { start, end }
    cursor = skipWhitespace(source, end)
    if (source[cursor] === ",") cursor = skipWhitespace(source, cursor + 1)
    else break
  }
  return result
}

function insertProperty(source: string, objectStart: number, property: string, value: string) {
  const objectEnd = valueEnd(source, objectStart)
  const close = objectEnd - 1
  const hasProperties = source.slice(objectStart + 1, close).trim().length > 0
  return `${source.slice(0, close)}${hasProperties ? "," : ""}${JSON.stringify(property)}:${value}${source.slice(close)}`
}

export function replaceBranchExclusionsConfig(configText: string, prefixes: string[]) {
  const parsed: unknown = JSON.parse(configText)
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new SyntaxError("Invalid JSON configuration.")

  const rootStart = skipWhitespace(configText, 0)
  const hub = propertyValue(configText, rootStart, "hub")
  if (!hub)
    return insertProperty(
      configText,
      rootStart,
      "hub",
      `{"excludedBranches":${JSON.stringify(prefixes)}}`,
    )
  if (configText[hub.start] !== "{") throw new SyntaxError("Invalid JSON configuration.")

  const excludedBranches = propertyValue(configText, hub.start, "excludedBranches")
  if (!excludedBranches)
    return insertProperty(configText, hub.start, "excludedBranches", JSON.stringify(prefixes))
  return `${configText.slice(0, excludedBranches.start)}${JSON.stringify(prefixes)}${configText.slice(excludedBranches.end)}`
}
