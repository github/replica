export type CursorShape = "default" | "pointer" | "text" | "grab" | "grabbing" | "not-allowed"

/**
 * Chooses the cursor a browser user would expect over an element.
 * Playwright serializes this function into the page, so it must stay self-contained.
 */
export function readCursorShape(element: Element): CursorShape {
  const textEntry =
    "textarea, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='searchbox'], " +
    "input:not([type='button'], [type='submit'], [type='reset'], [type='checkbox'], [type='radio'], " +
    "[type='range'], [type='color'], [type='file'], [type='image'], [type='hidden'])"
  const clickable =
    "a[href], button, summary, label, select, input, [role='button'], [role='link'], [role='menuitem'], " +
    "[role='menuitemcheckbox'], [role='menuitemradio'], [role='option'], [role='tab'], " +
    "[role='checkbox'], [role='radio'], [role='switch'], [role='treeitem'], [onclick]"
  const cssShapes: Record<string, CursorShape> = {
    pointer: "pointer",
    text: "text",
    "vertical-text": "text",
    grab: "grab",
    "-webkit-grab": "grab",
    grabbing: "grabbing",
    "-webkit-grabbing": "grabbing",
    "not-allowed": "not-allowed",
    "no-drop": "not-allowed",
  }
  const style = getComputedStyle(element)
  const cursor = style.cursor || "auto"
  const control = element.closest(`${textEntry}, ${clickable}`)
  // Browsers give buttons an arrow and disabled links a hand; recordings show intent instead.
  const disabled = control?.matches(":disabled, [aria-disabled='true']")
  if (disabled && ["auto", "default", "pointer"].includes(cursor)) return "not-allowed"
  if (cursor !== "auto" && cursor !== "default") return cssShapes[cursor] ?? "default"
  if (element.closest("[draggable='true']")) return "grab"
  if (element.closest(textEntry)) return "text"
  if (control) return "pointer"
  if (cursor === "default") return "default"
  const textNodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let textNode = textNodes.nextNode()
  while (textNode) {
    const parent = textNode.parentElement
    if (
      parent &&
      textNode.textContent?.trim() &&
      !parent.closest(`${textEntry}, ${clickable}`) &&
      getComputedStyle(parent).userSelect !== "none"
    ) {
      return "text"
    }
    textNode = textNodes.nextNode()
  }
  return "default"
}
