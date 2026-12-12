import type { CSSProperties } from "react"

import { hubMarkerPath } from "./geometry"
import type { HubDataVizSeriesStyle } from "./palette"

/** A legend or table swatch showing the series' colour, or its marker and line style. */
export function HubSeriesSwatch({
  style,
  kind,
}: {
  style: HubDataVizSeriesStyle
  kind: "area" | "line"
}) {
  return (
    <svg
      className="hub-chart__swatch"
      width="24"
      height="16"
      viewBox="0 0 24 16"
      aria-hidden="true"
      focusable="false"
      style={{ "--hub-series-color": style.color } as CSSProperties}
    >
      {kind === "area" ? (
        <rect className="hub-chart__swatch-area" x="3" y="1" width="18" height="14" rx="2" />
      ) : (
        <>
          <path className="hub-chart__swatch-line" d="M1,8 H23" strokeDasharray={style.dash} />
          <path className="hub-chart__marker" d={hubMarkerPath(style.marker, 12, 8, 4)} />
        </>
      )}
    </svg>
  )
}
