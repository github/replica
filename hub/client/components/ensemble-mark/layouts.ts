/**
 * The Ensemble mark is one set of rounded rectangles in a 120-unit square. Each layout places every
 * rectangle, so the mark can morph between them: a rectangle becomes a dot, a hatch line, or a
 * ring by changing its size, corner radius, fill, and stroke.
 */
export interface EnsembleMarkCell {
  x: number
  y: number
  width: number
  height: number
  rx: number
  "fill-opacity": number
  "stroke-width": number
}

export const ensembleMarkCellCount = 36

const center = 60

function round(value: number) {
  return Math.round(value * 100) / 100
}

function cell(
  cx: number,
  cy: number,
  width: number,
  height: number,
  ring = false,
): EnsembleMarkCell {
  return {
    x: round(cx - width / 2),
    y: round(cy - height / 2),
    width: round(width),
    height: round(height),
    rx: round(Math.min(width, height) / 2),
    "fill-opacity": ring ? 0 : 1,
    "stroke-width": ring ? 1.5 : 0,
  }
}

/** A perforated hexagon: six dots along each side. The resting state. */
export function latticeLayout(): EnsembleMarkCell[] {
  const radius = 44
  const corners = Array.from({ length: 6 }, (_, side) => {
    const angle = (Math.PI / 3) * side - Math.PI / 2
    return { x: center + radius * Math.cos(angle), y: center + radius * Math.sin(angle) }
  })
  return Array.from({ length: ensembleMarkCellCount }, (_, index) => {
    const side = Math.floor(index / 6)
    const from = corners[side]!
    const to = corners[(side + 1) % 6]!
    const t = (index % 6) / 6
    return cell(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, 7, 7)
  })
}

/** A triangle drawn in vertical hatching: eighteen columns, each broken once. */
export function hatchLayout(): EnsembleMarkCell[] {
  const columns = ensembleMarkCellCount / 2
  const base = 102
  const apex = 16
  const halfWidth = 42
  return Array.from({ length: ensembleMarkCellCount }, (_, index) => {
    const column = Math.floor(index / 2)
    const x = center - halfWidth + (column + 0.5) * ((halfWidth * 2) / columns)
    const top = base - (1 - Math.abs(x - center) / halfWidth) * (base - apex)
    const length = base - top
    // A deterministic break in each column gives the hatching an irregular, drawn rhythm.
    const split = top + length * (0.25 + ((column * 7) % 5) * 0.12)
    const gap = Math.min(4, length * 0.2)
    const [start, end] = index % 2 === 0 ? [top, split - gap / 2] : [split + gap / 2, base]
    return cell(x, (start + end) / 2, 1.8, Math.max(1.8, end - start))
  })
}

/** Overlapping rings on a hexagonal grid: many perspectives before they converge. */
export function ringsLayout(): EnsembleMarkCell[] {
  const spacing = 11
  const points: { x: number; y: number }[] = []
  for (let q = -3; q <= 3; q += 1) {
    for (let r = Math.max(-3, -q - 3); r <= Math.min(3, -q + 3); r += 1) {
      if (q === 0 && r === 0) continue
      points.push({
        x: center + spacing * (q + r / 2),
        y: center + spacing * r * (Math.sqrt(3) / 2),
      })
    }
  }
  return points.map((point, index) => {
    // Small fixed offsets keep the cluster from looking machine-perfect.
    const jitter = ((index * 37) % 7) - 3
    return cell(point.x + jitter * 0.4, point.y - jitter * 0.3, 13, 13, true)
  })
}
