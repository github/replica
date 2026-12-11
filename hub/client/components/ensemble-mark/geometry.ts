/**
 * Geometry for the Ensemble mark: a twisted ribbon of hatch lines sweeping through a glass sphere,
 * in a 120-unit square. One number, the twist phase, drives the whole drawing, so an animation
 * only has to ease that number and redraw.
 */
export interface EnsembleRibbonLine {
  x1: number
  y1: number
  x2: number
  y2: number
  opacity: number
  /** Whether this part of the band faces the viewer or shows its back. */
  face: "front" | "back"
}

export interface EnsembleRibbon {
  lines: EnsembleRibbonLine[]
  /** Polyline points for the ribbon's two edges. */
  edgeA: string
  edgeB: string
}

export const ensembleRibbonLineCount = 60

// The band's spine: a cubic curve that dips at the lower left and climbs to the upper right.
const spine = [
  { x: 4, y: 86 },
  { x: 46, y: 108 },
  { x: 62, y: 12 },
  { x: 116, y: 28 },
] as const

function round(value: number) {
  return Math.round(value * 100) / 100
}

type Spine = readonly { x: number; y: number }[]

/** The spine with its two inner control points drifted by `sway` (-1 to 1), like a slow current. */
function swayed(sway: number): Spine {
  const [a, b, c, d] = spine
  return [a, { x: b.x + 4 * sway, y: b.y - 7 * sway }, { x: c.x - 3 * sway, y: c.y + 8 * sway }, d]
}

function point(curve: Spine, t: number) {
  const u = 1 - t
  const [a, b, c, d] = curve as typeof spine
  return {
    x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x,
    y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y,
  }
}

function tangent(curve: Spine, t: number) {
  const u = 1 - t
  const [a, b, c, d] = curve as typeof spine
  const x = 3 * u * u * (b.x - a.x) + 6 * u * t * (c.x - b.x) + 3 * t * t * (d.x - c.x)
  const y = 3 * u * u * (b.y - a.y) + 6 * u * t * (c.y - b.y) + 3 * t * t * (d.y - c.y)
  const length = Math.hypot(x, y) || 1
  return { x: x / length, y: y / length }
}

export function ensembleRibbon(phase: number, sway = 0): EnsembleRibbon {
  const curve = swayed(sway)
  const lines: EnsembleRibbonLine[] = []
  const edgeA: string[] = []
  const edgeB: string[] = []
  for (let index = 0; index < ensembleRibbonLineCount; index += 1) {
    const t = index / (ensembleRibbonLineCount - 1)
    const center = point(curve, t)
    const direction = tangent(curve, t)
    // Hatch lines cross the band at right angles to its spine.
    const normal = { x: -direction.y, y: direction.x }
    // The band's apparent width follows a cosine: at zero it is edge-on, then it flips over.
    // At rest the band turns edge-on near the lower left, shows its face through the middle, and
    // curls over again toward the upper right.
    const twist = Math.cos(phase - 2.14 + t * Math.PI * 1.5)
    const half = 14 * twist
    const a = { x: center.x + normal.x * half, y: center.y + normal.y * half }
    const b = { x: center.x - normal.x * half, y: center.y - normal.y * half }
    lines.push({
      x1: round(a.x),
      y1: round(a.y),
      x2: round(b.x),
      y2: round(b.y),
      opacity: round(0.45 + 0.55 * Math.abs(twist)),
      face: twist >= 0 ? "front" : "back",
    })
    edgeA.push(`${round(a.x)},${round(a.y)}`)
    edgeB.push(`${round(b.x)},${round(b.y)}`)
  }
  return { lines, edgeA: edgeA.join(" "), edgeB: edgeB.join(" ") }
}
