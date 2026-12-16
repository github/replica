import { readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import postcss from "postcss"

export function splitCanvasStyles(css) {
  const maxBytes = 1_000_000
  const totalBytes = Buffer.byteLength(css)
  let bestOffset = totalBytes <= maxBytes ? css.length : undefined
  let bestDifference = totalBytes
  let previousOffset = 0
  let bytesBefore = 0

  for (const node of postcss.parse(css).nodes) {
    const offset = node.source.start.offset
    bytesBefore += Buffer.byteLength(css.slice(previousOffset, offset))
    previousOffset = offset
    const bytesAfter = totalBytes - bytesBefore
    const difference = Math.abs(bytesBefore - bytesAfter)
    if (
      offset > 0 &&
      bytesBefore <= maxBytes &&
      bytesAfter <= maxBytes &&
      difference < bestDifference
    ) {
      bestOffset = offset
      bestDifference = difference
    }
  }

  if (bestOffset === undefined) {
    throw new Error("Canvas styles cannot be split into two files within the installer limit.")
  }
  return [css.slice(0, bestOffset), css.slice(bestOffset)]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const stylesheet = new URL(
    "../../.github/extensions/replica-prototype/assets/renderer.css",
    import.meta.url,
  )
  const [first, second] = splitCanvasStyles(await readFile(stylesheet, "utf8"))
  await writeFile(stylesheet, first)
  await writeFile(new URL("renderer-overflow.css", stylesheet), second)
}
