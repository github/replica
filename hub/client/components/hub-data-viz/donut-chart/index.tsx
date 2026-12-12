import type { CSSProperties } from "react"

import { HubChartFrame } from "../chart-frame"
import type { HubChartCommonProps } from "../chart-frame"
import { HubChartTooltip } from "../chart-tooltip"
import { formatHubValue } from "../format"
import type { HubValueFormat } from "../format"
import { useHubChartId } from "../geometry"
import { hubSeriesStyle } from "../palette"
import type { HubDataVizHue } from "../palette"
import { useHubChartMarks } from "../use-chart-marks"
import { useHubChartWidth } from "../use-chart-width"

export interface HubDonutSegment {
  label: string
  value: number
  hue?: HubDataVizHue
}

type Props = HubChartCommonProps & {
  /** Up to five parts read well; group the rest as "Other". */
  segments: readonly HubDonutSegment[]
  valueFormat?: HubValueFormat
  locale?: string
  /** Text under the total in the centre. */
  centerLabel?: string
  /** Header for the label column in the table view. */
  categoryLabel?: string
}

const MAX_DIAMETER = 200

function arcPath(cx: number, cy: number, outer: number, inner: number, start: number, end: number) {
  const sweep = Math.min(end - start, Math.PI * 2 - 0.0001)
  const finish = start + sweep
  const large = sweep > Math.PI ? 1 : 0

  function point(radius: number, angle: number) {
    return `${cx + radius * Math.sin(angle)},${cy - radius * Math.cos(angle)}`
  }

  return [
    `M${point(outer, start)}`,
    `A${outer},${outer} 0 ${large} 1 ${point(outer, finish)}`,
    `L${point(inner, finish)}`,
    `A${inner},${inner} 0 ${large} 0 ${point(inner, start)}`,
    "Z",
  ].join("")
}

/** Shows a part-to-whole split of a single total. */
export function HubDonutChart({
  segments,
  valueFormat,
  locale,
  centerLabel = "Total",
  categoryLabel = "Category",
  ...frameProps
}: Props) {
  const id = useHubChartId()
  const [canvasRef, width] = useHubChartWidth()
  const total = segments.reduce((sum, segment) => sum + Math.max(0, segment.value), 0)
  const styles = segments.map((segment, index) => hubSeriesStyle(index, segment.hue))
  const { markProps, tooltip } = useHubChartMarks([segments.map((segment) => segment.value > 0)])
  const diameter = Math.min(MAX_DIAMETER, width)
  const outer = diameter / 2 - 4
  const inner = outer * 0.62
  const cx = width / 2
  const cy = diameter / 2
  const angles = segments.reduce<{ start: number; end: number }[]>((list, segment) => {
    const start = list[list.length - 1]?.end ?? 0
    const sweep = total > 0 ? (Math.max(0, segment.value) / total) * Math.PI * 2 : 0
    return [...list, { start, end: start + sweep }]
  }, [])

  function format(value: number) {
    return formatHubValue(value, valueFormat, locale)
  }
  function percent(value: number) {
    return formatHubValue(
      total > 0 ? value / total : 0,
      { style: "percent", maximumFractionDigits: 1 },
      locale,
    )
  }

  return (
    <HubChartFrame
      {...frameProps}
      id={id}
      empty={total <= 0}
      skeleton="donut"
      legend={segments.map((segment, index) => ({
        label: `${segment.label} ${percent(segment.value)}`,
        style: styles[index] ?? hubSeriesStyle(index),
        kind: "area",
      }))}
      table={{
        columns: [categoryLabel, "Value", "Share"],
        rows: [
          ...segments.map((segment) => [
            segment.label,
            format(segment.value),
            percent(segment.value),
          ]),
          ["Total", format(total), percent(total)],
        ],
      }}
    >
      <div ref={canvasRef} className="hub-chart__canvas">
        <svg
          className="hub-chart__svg"
          width={width}
          height={diameter}
          role="group"
          aria-roledescription="donut chart"
          aria-labelledby={`${id}-title`}
        >
          {segments.map((segment, index) => {
            const angle = angles[index]
            if (segment.value <= 0 || !angle) return null
            const style = styles[index] ?? hubSeriesStyle(index)
            const middle = (angle.start + angle.end) / 2
            const radius = (outer + inner) / 2
            const formatted = format(segment.value)

            return (
              <g
                key={segment.label}
                {...markProps(0, index, {
                  label: `${frameProps.title}, ${segment.label}: ${formatted} (${percent(segment.value)})`,
                  x: cx + radius * Math.sin(middle),
                  y: cy - radius * Math.cos(middle),
                  tooltip: {
                    heading: segment.label,
                    rows: [{ label: percent(segment.value), value: formatted, style }],
                  },
                })}
                style={{ "--hub-series-color": style.color } as CSSProperties}
              >
                <path
                  className="hub-chart__arc"
                  d={arcPath(cx, cy, outer, inner, angle.start, angle.end)}
                />
              </g>
            )
          })}
          <g aria-hidden="true">
            <text className="hub-chart__center-value" x={cx} y={cy} textAnchor="middle">
              {format(total)}
            </text>
            <text className="hub-chart__center-label" x={cx} y={cy + 18} textAnchor="middle">
              {centerLabel}
            </text>
          </g>
        </svg>
        <HubChartTooltip tooltip={tooltip} width={width} />
      </div>
    </HubChartFrame>
  )
}
