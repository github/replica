// A static dithered field that grows from the lower-right corner, echoing Hub's home art.
const CELL = 8
const canvas = document.querySelector(".pixel-grid")
const context = canvas.getContext("2d")

// Interleave reversed coordinate bits to get the 8×8 Bayer rank, as Hub's gradient does.
function bayer(column, row) {
  let rank = 0
  for (let bit = 0; bit < 3; bit++) {
    const columnBit = (column >> bit) & 1
    const rowBit = (row >> bit) & 1
    rank = rank * 4 + 2 * (columnBit ^ rowBit) + columnBit
  }
  return (rank + 0.5) / 64
}

function smoothstep(value) {
  const t = Math.max(0, Math.min(1, value))
  return t * t * (3 - 2 * t)
}

function draw() {
  const width = window.innerWidth
  const height = window.innerHeight
  const scale = window.devicePixelRatio || 1
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  context.setTransform(scale, 0, 0, scale, 0, 0)
  context.clearRect(0, 0, width, height)

  const styles = getComputedStyle(document.documentElement)
  const reach = Math.max(360, Math.hypot(width, height) * 0.46)
  const pixels = new Path2D()
  const highlights = new Path2D()

  // Count cells from the corner so the pattern stays anchored there while resizing.
  for (let row = 0; row * CELL < height; row++) {
    for (let column = 0; column * CELL < width; column++) {
      const dx = column * CELL + CELL / 2
      const dy = row * CELL + CELL / 2
      const angle = Math.atan2(dy, dx)
      const edge =
        reach * (1 + Math.sin(angle * 5 + 0.7) * 0.05 + Math.sin(angle * 11 + 0.4) * 0.02)
      const closeness = 1 - Math.hypot(dx, dy) / edge
      if (closeness <= 0) continue

      // Cap density so even the corner stays dithered rather than solid.
      if (smoothstep(closeness / 0.85) * 0.82 <= bayer(column, row)) continue

      const x = width - (column + 1) * CELL
      const y = height - (row + 1) * CELL
      const target =
        smoothstep((closeness - 0.5) / 0.35) > bayer(column + 3, row + 5) ? highlights : pixels
      target.rect(x, y, CELL, CELL)
    }
  }

  context.globalAlpha = Number(styles.getPropertyValue("--grid-opacity")) || 0.2
  context.fillStyle = styles.getPropertyValue("--grid-pixel").trim()
  context.fill(pixels)
  context.fillStyle = styles.getPropertyValue("--grid-highlight").trim()
  context.fill(highlights)
}

let frame = null
function scheduleDraw() {
  if (frame !== null) return
  frame = requestAnimationFrame(() => {
    frame = null
    draw()
  })
}

window.addEventListener("resize", scheduleDraw)
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", scheduleDraw)
draw()
