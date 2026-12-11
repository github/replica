import { PauseIcon, PlayIcon } from "@primer/octicons-react"
import { IconButton } from "@primer/react"
import { useEffect, useId, useRef, useState } from "react"

import { ensembleRibbon } from "./geometry"
import "./styles.css"

export interface EnsembleMarkProps {
  className?: string
}

const rest = ensembleRibbon(0)

interface Playback {
  pause(): unknown
  play(): unknown
}

/**
 * The Ensemble mark: a hatched ribbon drifting through a glass sphere. The motion is continuous,
 * so a pause control sits beside it (WCAG 2.2.2). With reduced motion it stays at rest, shows no
 * control, and anime.js is never loaded.
 */
export function EnsembleMark({ className }: EnsembleMarkProps) {
  const root = useRef<SVGSVGElement>(null)
  const playback = useRef<Playback[]>([])
  // Hub renders this page only in the browser, so the preference can be read on first render.
  const [moving] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  const [paused, setPaused] = useState(false)
  // Gradient and clip ids must be unique on the page and safe inside url(#…).
  const id = `ensemble-mark-${useId().replace(/[^a-zA-Z0-9]/g, "")}`

  useEffect(() => {
    const svg = root.current
    if (!svg || !moving) return
    let disposed = false
    let dispose: (() => void) | null = null

    void import("animejs").then(({ createTimer }) => {
      if (disposed) return
      const lines = Array.from(svg.querySelectorAll<SVGLineElement>(".ensemble-mark__hatch line"))
      const [edgeA, edgeB] = Array.from(svg.querySelectorAll<SVGPolylineElement>("polyline"))
      const state = { phase: 0, sway: 0 }

      function draw() {
        const ribbon = ensembleRibbon(state.phase, state.sway)
        ribbon.lines.forEach((line, index) => {
          const element = lines[index]
          if (!element) return
          element.setAttribute("x1", String(line.x1))
          element.setAttribute("y1", String(line.y1))
          element.setAttribute("x2", String(line.x2))
          element.setAttribute("y2", String(line.y2))
          element.setAttribute("stroke-opacity", String(line.opacity))
          element.setAttribute("class", `ensemble-mark__line--${line.face}`)
        })
        edgeA?.setAttribute("points", ribbon.edgeA)
        edgeB?.setAttribute("points", ribbon.edgeB)
      }

      // Two slow sine drifts on one clock, with periods that never line up, so the motion does
      // not visibly repeat: the band breathes through part of a twist while its spine sways.
      // Both start at zero, the resting pose, so motion begins without a jump.
      const clock = createTimer({
        loop: true,
        duration: 7000 * 9300,
        onUpdate: (timer) => {
          const time = timer.currentTime
          state.phase = 0.7 * Math.sin((time / 7000) * Math.PI * 2)
          state.sway = Math.sin((time / 9300) * Math.PI * 2)
          draw()
        },
      })
      playback.current = [clock]
      dispose = () => {
        clock.cancel()
        playback.current = []
        state.phase = 0
        state.sway = 0
        draw()
      }
    })

    return () => {
      disposed = true
      dispose?.()
    }
  }, [moving])

  function togglePaused() {
    const next = !paused
    for (const animation of playback.current) {
      if (next) animation.pause()
      else animation.play()
    }
    setPaused(next)
  }

  return (
    <div className={`ensemble-mark${className ? ` ${className}` : ""}`}>
      <svg
        ref={root}
        viewBox="0 0 120 120"
        aria-hidden="true"
        focusable="false"
        className="ensemble-mark__figure"
      >
        <defs>
          <radialGradient id={`${id}-glass`} cx="0.42" cy="0.4" r="0.62">
            <stop offset="0.7" className="ensemble-mark__glass-light" />
            <stop offset="1" className="ensemble-mark__glass-shade" />
          </radialGradient>
          <clipPath id={`${id}-clip`}>
            <circle cx="60" cy="60" r="52" />
          </clipPath>
        </defs>
        <circle
          cx="60"
          cy="60"
          r="52"
          fill={`url(#${id}-glass)`}
          className="ensemble-mark__glass"
        />
        <g clipPath={`url(#${id}-clip)`}>
          <g className="ensemble-mark__hatch">
            {rest.lines.map((line, index) => (
              <line
                // The lines are a fixed set; their order is their identity as the ribbon moves.
                key={index}
                x1={line.x1}
                y1={line.y1}
                x2={line.x2}
                y2={line.y2}
                strokeOpacity={line.opacity}
                className={`ensemble-mark__line--${line.face}`}
              />
            ))}
          </g>
          <polyline points={rest.edgeA} className="ensemble-mark__edge" />
          <polyline points={rest.edgeB} className="ensemble-mark__edge" />
        </g>
      </svg>
      {moving ? (
        <IconButton
          variant="invisible"
          size="small"
          icon={paused ? PlayIcon : PauseIcon}
          aria-label={
            paused ? "Play the Ensemble mark's motion" : "Pause the Ensemble mark's motion"
          }
          aria-pressed={paused}
          className="ensemble-mark__toggle"
          onClick={togglePaused}
        />
      ) : null}
    </div>
  )
}
