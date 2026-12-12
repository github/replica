import { useId } from "react"

import type { HubDataVizMarker } from "./palette"

export function hubMarkerPath(shape: HubDataVizMarker, cx: number, cy: number, r: number) {
  switch (shape) {
    case "circle":
      return `M${cx - r},${cy}a${r},${r} 0 1,0 ${r * 2},0a${r},${r} 0 1,0 ${-r * 2},0Z`
    case "square": {
      const s = r * 0.9
      return `M${cx - s},${cy - s}h${s * 2}v${s * 2}h${-s * 2}Z`
    }
    case "triangle":
      return `M${cx},${cy - r * 1.15}L${cx + r * 1.1},${cy + r * 0.85}L${cx - r * 1.1},${cy + r * 0.85}Z`
    case "triangle-down":
      return `M${cx},${cy + r * 1.15}L${cx + r * 1.1},${cy - r * 0.85}L${cx - r * 1.1},${cy - r * 0.85}Z`
    case "diamond":
      return `M${cx},${cy - r * 1.25}L${cx + r * 1.25},${cy}L${cx},${cy + r * 1.25}L${cx - r * 1.25},${cy}Z`
    case "cross": {
      const a = r * 1.1
      const b = r * 0.4
      return `M${cx - b},${cy - a}h${b * 2}v${a - b}h${a - b}v${b * 2}h${b - a}v${a - b}h${-b * 2}v${b - a}h${b - a}v${-b * 2}h${a - b}Z`
    }
  }
}

/** A stable, CSS-safe id prefix for SVG references such as `url(#…)`. */
export function useHubChartId() {
  return `hub-chart-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`
}
