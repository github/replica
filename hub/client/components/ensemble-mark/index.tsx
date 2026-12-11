import { useEffect, useRef } from "react"

import { hatchLayout, latticeLayout, ringsLayout } from "./layouts"
import type { EnsembleMarkCell } from "./layouts"
import "./styles.css"

export interface EnsembleMarkProps {
  className?: string
}

const rest = latticeLayout()
// Many perspectives, a working build, then one shared structure. Back to rest, under five seconds.
const sequence = [ringsLayout(), hatchLayout(), rest]
const properties = ["x", "y", "width", "height", "rx", "fill-opacity", "stroke-width"] as const

/** Anime.js tween values for one layout: each rectangle moves to its own cell. */
function tweensFor(layout: EnsembleMarkCell[]) {
  return Object.fromEntries(
    properties.map((property) => [
      property,
      (_target?: unknown, index = 0) => layout[index]?.[property] ?? 0,
    ]),
  )
}

/**
 * The Ensemble mark: a geometric figure that morphs once when it appears and again on hover.
 * Decorative. With reduced motion it stays at rest and anime.js is never loaded.
 */
export function EnsembleMark({ className }: EnsembleMarkProps) {
  const root = useRef<SVGSVGElement>(null)

  useEffect(() => {
    const svg = root.current
    if (!svg || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    let disposed = false
    let dispose: (() => void) | null = null

    void import("animejs").then(({ createTimeline, stagger }) => {
      if (disposed) return
      const cells = Array.from(svg.querySelectorAll("rect"))
      function play() {
        const timeline = createTimeline({ defaults: { duration: 900, ease: "inOutCubic" } })
        sequence.forEach((layout, step) => {
          timeline.add(
            cells,
            {
              ...tweensFor(layout),
              delay: stagger(12, { from: "center" }),
            },
            step === 0 ? 0 : "+=350",
          )
        })
        return timeline
      }
      let timeline = play()
      function replay() {
        if (timeline.completed) timeline = play()
      }
      svg.addEventListener("pointerenter", replay)
      dispose = () => {
        svg.removeEventListener("pointerenter", replay)
        timeline.revert()
      }
    })

    return () => {
      disposed = true
      dispose?.()
    }
  }, [])

  return (
    <svg
      ref={root}
      viewBox="0 0 120 120"
      aria-hidden="true"
      focusable="false"
      className={`ensemble-mark${className ? ` ${className}` : ""}`}
    >
      {rest.map((cell, index) => (
        <rect
          // The cells are a fixed set; their order is their identity across layouts.
          key={index}
          x={cell.x}
          y={cell.y}
          width={cell.width}
          height={cell.height}
          rx={cell.rx}
          fillOpacity={cell["fill-opacity"]}
          strokeWidth={cell["stroke-width"]}
        />
      ))}
    </svg>
  )
}
